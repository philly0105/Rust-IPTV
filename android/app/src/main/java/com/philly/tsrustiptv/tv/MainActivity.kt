package com.philly.tsrustiptv.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.net.http.SslError
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.webkit.HttpAuthHandler
import android.webkit.JavascriptInterface
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.media3.ui.PlayerView
import org.json.JSONObject

/**
 * The whole app: the server's `/tv` page in a full-screen WebView, the native player over it, and
 * a setup screen for the server's address. The page lists channels and moves with the D-pad
 * (arrow keys, Select as Enter); this activity keeps Back, Menu and, while the player shows, the
 * channel keys, and talks to the page through `window.TsrustNative` / `window.tsrustTv`.
 */
class MainActivity : Activity() {
    private lateinit var settings: ServerSettings
    private lateinit var web: WebView
    private lateinit var player: PlayerController
    private lateinit var setup: View
    private lateinit var setupServer: EditText
    private lateinit var setupUser: EditText
    private lateinit var setupPassword: EditText
    private lateinit var setupError: TextView

    /** The server the page was opened on; navigation and the bridge stay on it. */
    private var server: ServerOrigin? = null

    /** The page's current URL, read on the bridge's thread to check who is calling. */
    @Volatile
    private var pageUrl: String? = null

    /** Basic auth answers sent for the current page load, so a wrong password can't loop. */
    private var authTries = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        settings = ServerSettings(this)
        web = findViewById(R.id.web)
        setup = findViewById(R.id.setup)
        setupServer = findViewById(R.id.setup_server)
        setupUser = findViewById(R.id.setup_user)
        setupPassword = findViewById(R.id.setup_password)
        setupError = findViewById(R.id.setup_error)
        findViewById<Button>(R.id.setup_connect).setOnClickListener { connect() }
        player = PlayerController(
            context = this,
            layer = findViewById(R.id.player_layer),
            view = findViewById<PlayerView>(R.id.player_view),
            banner = findViewById(R.id.banner),
            bannerTitle = findViewById(R.id.banner_title),
            bannerSubtitle = findViewById(R.id.banner_subtitle),
            onEvent = { state, message -> runScript(onPlayerScript(state, message)) },
        )
        configureWebView()

        val saved = settings.origin
        if (saved == null) showSetup(null) else openServer(saved)
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun configureWebView() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            userAgentString = "$userAgentString TsrustIPTV-FireTV/${BuildConfig.VERSION_NAME}"
        }
        web.setBackgroundColor(getColor(R.color.background))
        web.webViewClient = Client()
        web.addJavascriptInterface(Bridge(), "TsrustNative")
    }

    private fun openServer(origin: ServerOrigin) {
        server = origin
        authTries = 0
        hideSetup()
        web.loadUrl(origin.tvUrl())
        web.requestFocus()
    }

    // --- Setup screen ---------------------------------------------------------------------------

    private fun showSetup(error: String?) {
        player.close(report = false)
        setupServer.setText(settings.origin?.toString() ?: "")
        setupUser.setText(settings.user)
        setupPassword.setText(settings.password)
        setupError.text = error.orEmpty()
        setupError.visibility = if (error == null) View.GONE else View.VISIBLE
        setup.visibility = View.VISIBLE
        setupServer.requestFocus()
    }

    private fun hideSetup() {
        setup.visibility = View.GONE
        getSystemService(InputMethodManager::class.java)?.hideSoftInputFromWindow(setup.windowToken, 0)
    }

    private val setupShowing: Boolean get() = setup.visibility == View.VISIBLE

    private fun connect() {
        val origin = ServerOrigin.fromUserInput(setupServer.text.toString())
        if (origin == null) {
            setupError.setText(R.string.error_address)
            setupError.visibility = View.VISIBLE
            setupServer.requestFocus()
            return
        }
        settings.save(origin, setupUser.text.toString().trim(), setupPassword.text.toString())
        openServer(origin)
    }

    // --- Keys ---------------------------------------------------------------------------------------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        if (setupShowing) {
            if (code == KeyEvent.KEYCODE_BACK && settings.origin != null) {
                if (event.action == KeyEvent.ACTION_UP) settings.origin?.let { openServer(it) }
                return true
            }
            return super.dispatchKeyEvent(event)
        }

        if (player.isShowing) {
            val action = PlayerKeys.actionFor(code)
            if (action == PlayerAction.IGNORE) return super.dispatchKeyEvent(event)
            // One action per press; holding a key doesn't race through the list.
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                when (action) {
                    PlayerAction.CLOSE, PlayerAction.STOP -> player.close()
                    PlayerAction.SHOW_INFO -> player.showBanner()
                    PlayerAction.PLAY_PAUSE -> player.togglePause()
                    else -> PlayerKeys.zapStep(action)?.let { runScript(zapScript(it)) }
                }
            }
            return true
        }

        when (code) {
            KeyEvent.KEYCODE_BACK -> {
                if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) back()
                return true
            }
            KeyEvent.KEYCODE_MENU -> {
                if (event.action == KeyEvent.ACTION_UP) showSetup(null)
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    /** Back with the list showing: the page steps back if it can, else the app closes. */
    private fun back() {
        if (!isOnServer()) {
            server?.let { openServer(it) } ?: finish()
            return
        }
        web.evaluateJavascript(BACK_SCRIPT) { used -> if (used != "true") finish() }
    }

    // --- Page ---------------------------------------------------------------------------------------

    private fun isOnServer(): Boolean = server?.owns(pageUrl) == true

    private fun runScript(script: String) {
        if (isOnServer()) web.evaluateJavascript(script, null)
    }

    /** `window.TsrustNative`. Its methods run on a WebView thread, so each posts to the main one. */
    private inner class Bridge {
        @JavascriptInterface
        fun play(requestJson: String) {
            if (!isOnServer()) return
            val request = try {
                val o = JSONObject(requestJson)
                PlayRequest(
                    url = o.getString("url"),
                    kind = o.optString("kind", "direct"),
                    title = o.optString("title"),
                    subtitle = o.optString("subtitle").takeIf { o.has("subtitle") && it.isNotBlank() },
                    channelNumber = if (o.has("channelNumber")) o.optInt("channelNumber") else null,
                )
            } catch (_: Exception) {
                return
            }
            runOnUiThread { play(request) }
        }

        @JavascriptInterface
        fun stop() {
            if (isOnServer()) runOnUiThread { player.close() }
        }

        @JavascriptInterface
        fun version(): String = BuildConfig.VERSION_NAME
    }

    private fun play(request: PlayRequest) {
        val origin = server ?: return
        val refusal = request.refusal(origin)
        if (refusal != null) {
            runScript(onPlayerScript("error", getString(R.string.player_refused)))
            return
        }
        player.play(request, basicAuthHeader(settings.user, settings.password))
    }

    private inner class Client : WebViewClient() {
        /** Links to anywhere but the server stay closed: the app is only for this server. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
            server?.owns(request.url.toString()) != true

        override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
            pageUrl = url
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            pageUrl = url
        }

        override fun onPageFinished(view: WebView, url: String?) {
            pageUrl = url
            authTries = 0
        }

        override fun onReceivedHttpAuthRequest(view: WebView, handler: HttpAuthHandler, host: String?, realm: String?) {
            val origin = server
            val user = settings.user
            val password = settings.password
            when {
                origin == null || !host.equals(origin.host, ignoreCase = true) -> handler.cancel()
                user.isEmpty() && password.isEmpty() -> {
                    handler.cancel()
                    showSetup(getString(R.string.error_password))
                }
                authTries >= 1 -> {
                    handler.cancel()
                    showSetup(getString(R.string.error_password_wrong))
                }
                else -> {
                    authTries++
                    handler.proceed(user, password)
                }
            }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showSetup(getString(R.string.error_unreachable))
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            showSetup(getString(R.string.error_certificate))
        }
    }

    // --- Lifecycle ------------------------------------------------------------------------------

    override fun onStop() {
        super.onStop()
        // Leaving the app (Home, the screensaver) stops the stream rather than keep it running.
        player.close()
    }

    override fun onDestroy() {
        player.release()
        web.removeJavascriptInterface("TsrustNative")
        web.destroy()
        super.onDestroy()
    }
}
