// The "Add from phone" web server (sources area; a port of the Roku PhoneAddTask): a small
// HTTP/1.1 server on port 8888 with up to 8 connections at once. Each connection is read until its
// request is complete, answered by `PhoneSession` (core/SourcesWeb.kt) and closed. Requests
// outside /{code} count as wrong guesses; after 10 of them the server closes (error "locked").
//
// It only listens and answers: it opens no connection of its own. It logs nothing: paths hold the
// code, and form values are addresses, user names, passwords and MACs.
package com.philly.tsrustiptv.tv.ui.sources

import android.os.Handler
import android.os.Looper
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.WriterException
import com.google.zxing.common.BitMatrix
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import com.philly.tsrustiptv.core.PhoneSession
import com.philly.tsrustiptv.core.PhoneStatus
import com.philly.tsrustiptv.core.PhoneSubmission
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.SourcesWeb
import java.io.IOException
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketException
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

/**
 * One run of the server, from [start] to [stop]. The callbacks come on the main thread and stop
 * coming after [stop]: `onListening` with the address to show and its QR code (modules with a
 * four-module quiet zone, null if it couldn't be drawn), `onSubmitted` with each valid submission,
 * `onError` once with noNetwork, portBusy or locked when the server can't run (it has stopped).
 */
class PhoneServer(
    private val text: (String) -> String,
    private val onListening: (address: String, qr: BitMatrix?) -> Unit,
    private val onSubmitted: (PhoneSubmission) -> Unit,
    private val onError: (code: String) -> Unit,
) {
    private val main = Handler(Looper.getMainLooper())
    private val clients = ConcurrentHashMap.newKeySet<Socket>()

    @Volatile
    private var stopped = false

    @Volatile
    private var server: ServerSocket? = null

    @Volatile
    private var session: PhoneSession? = null

    fun start() {
        thread(name = "phone-add", isDaemon = true) { run() }
    }

    /** Closes the server and every connection. */
    fun stop() {
        stopped = true
        close()
    }

    /** Tells the phone's "Sent" page what happened to its submission. */
    fun report(status: PhoneStatus) {
        session?.status = status
    }

    private fun post(block: () -> Unit) {
        main.post { if (!stopped) block() }
    }

    /** The server can't go on: says why, then stops. */
    private fun fail(code: String) {
        main.post {
            if (!stopped) {
                stopped = true
                onError(code)
            }
        }
        close()
    }

    private fun close() {
        try {
            server?.close()
        } catch (e: IOException) {
            // Closing anyway.
        }
        for (client in clients) closeQuietly(client)
    }

    private fun closeQuietly(socket: Socket) {
        try {
            socket.close()
        } catch (e: IOException) {
            // Closing anyway.
        }
    }

    private fun run() {
        val ip = lanAddress() ?: return fail("noNetwork")
        val socket = listen() ?: return fail("portBusy")
        server = socket
        if (stopped) return close()
        val phone = PhoneSession(Sources.newCode(), text) { submission -> post { onSubmitted(submission) } }
        session = phone
        val address = "http://$ip:${SourcesWeb.PORT}/${phone.code}"
        val qr = qrCode(address)
        post { onListening(address, qr) }
        while (!stopped) {
            val client = try {
                socket.accept()
            } catch (e: IOException) {
                break
            }
            if (clients.size >= MAX_CLIENTS) {
                closeQuietly(client)
                continue
            }
            clients.add(client)
            thread(name = "phone-add-client", isDaemon = true) {
                try {
                    serve(client, phone)
                } catch (e: IOException) {
                    // The phone went away or sent nothing in time.
                } finally {
                    closeQuietly(client)
                    clients.remove(client)
                }
                if (phone.locked) fail("locked")
            }
        }
        close()
    }

    /** Reads one request and answers it. A connection that sends nothing complete in 15 seconds is dropped. */
    private fun serve(client: Socket, phone: PhoneSession) {
        val deadline = System.currentTimeMillis() + IDLE_MS
        val request = phone.request()
        val buffer = ByteArray(4096)
        val input = client.getInputStream()
        while (true) {
            val left = deadline - System.currentTimeMillis()
            if (left <= 0) return
            client.soTimeout = left.toInt()
            val n = input.read(buffer)
            if (n <= 0) return
            val response = request.feed(buffer, n) ?: continue
            val out = client.getOutputStream()
            out.write(response.toByteArray(Charsets.UTF_8))
            out.flush()
            client.shutdownOutput()
            return
        }
    }

    /**
     * The listening socket, or null. A screen opened right after another closed can find the port
     * still held for a moment, so it tries for about three seconds.
     */
    private fun listen(): ServerSocket? {
        repeat(10) {
            if (stopped) return null
            val socket = ServerSocket()
            try {
                socket.reuseAddress = true
                socket.bind(InetSocketAddress(SourcesWeb.PORT), MAX_CLIENTS)
                return socket
            } catch (e: IOException) {
                try {
                    socket.close()
                } catch (ignored: IOException) {
                    // Trying again.
                }
            }
            Thread.sleep(300)
        }
        return null
    }

    companion object {
        private const val MAX_CLIENTS = 8
        private const val IDLE_MS = 15_000L

        /** The TV's IPv4 address on the local network (Wi-Fi or Ethernet first), or null. */
        fun lanAddress(): String? {
            val found = ArrayList<Pair<String, String>>()
            try {
                for (nic in NetworkInterface.getNetworkInterfaces() ?: return null) {
                    if (!nic.isUp || nic.isLoopback) continue
                    for (address in nic.inetAddresses) {
                        val ip = (address as? Inet4Address)?.takeIf { !it.isLoopbackAddress && !it.isLinkLocalAddress }?.hostAddress ?: continue
                        if (SourcesWeb.isIpv4(ip)) found.add(nic.name to ip)
                    }
                }
            } catch (e: SocketException) {
                return null
            }
            val local = found.firstOrNull { (name, _) -> name.startsWith("wlan") || name.startsWith("eth") }
            return (local ?: found.firstOrNull())?.second
        }

        /** The address as a QR code: level M, with the four-module quiet zone around it. */
        fun qrCode(address: String): BitMatrix? = try {
            val hints = mapOf(EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M, EncodeHintType.MARGIN to 4)
            QRCodeWriter().encode(address, BarcodeFormat.QR_CODE, 0, 0, hints)
        } catch (e: WriterException) {
            null
        }
    }
}
