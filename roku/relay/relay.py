#!/usr/bin/env python3
"""Single-session relay. /start selects copy, 1080p compatibility or live fallback.
/index and /search search an Xtream account's whole catalog (catalog.py).
Only /start, /ping, /stop, /index and /search take the private key. Segment URLs include a random
session id. Do not log request lines, ffmpeg output or provider addresses.
"""

import hmac
import http.server
import ipaddress
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse

import catalog

KEY = os.environ.get("RELAY_KEY", "")
WORK = os.environ.get("RELAY_WORK", "/work")
PORT = int(os.environ.get("RELAY_PORT", "8099"))
IDLE = int(os.environ.get("RELAY_IDLE_SECONDS", "45"))
UA = os.environ.get("RELAY_USER_AGENT", "VLC/3.0.18 LibVLC/3.0.18")
QSV = os.environ.get("RELAY_QSV") == "1"
PROTOCOLS = "http,https,tcp,tls,crypto,httpproxy"
READY_SEGMENTS = 2
READY_TIMEOUT = 40

lock = threading.Lock()
session = None  # {"id", "proc", "dir", "last"}


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


def blocked_host(host):
    """True when the host is missing or resolves to any non-public address."""
    if not host:
        return True
    try:
        infos = socket.getaddrinfo(host, None)
    except (OSError, UnicodeError):
        return True
    cgnat = ipaddress.ip_network("100.64.0.0/10")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
                or ip.is_reserved or ip.is_unspecified or (ip.version == 4 and ip in cgnat)):
            return True
    return False


def allowed_url(url):
    """True for an http(s) address on a public host."""
    try:
        target = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    return target.scheme in ("http", "https") and not blocked_host(target.hostname)


catalogs = catalog.Catalogs(allowed_url, lambda: session is not None, UA, log)


def is_dovi_p5(video, frames):
    """Profile 5 uses IPTPQc2 with no HDR10-compatible base layer."""
    if video.get("codec_name") != "hevc":
        return False
    for data in video.get("side_data_list", []):
        if "dv_profile" in data:
            return data["dv_profile"] == 5
    # Remuxed titles can lose the container's Dolby Vision configuration record.
    return any(
        data.get("side_data_type") == "Dolby Vision Metadata"
        and data.get("vdr_rpu_profile") == 0 and data.get("bl_video_full_range_flag") == 1
        for frame in frames if frame.get("stream_index") == video["index"]
        for data in frame.get("side_data_list", [])
    )


def probe(url):
    """Inspect tracks and a bounded sample of packets on the same provider request."""
    cmd = ["ffprobe", "-v", "error", "-user_agent", UA, "-protocol_whitelist", PROTOCOLS,
           "-rw_timeout", "15000000", "-read_intervals", "%+#64", "-show_entries",
           "format=duration:stream=index,codec_type,codec_name,channels,width,height,pix_fmt,color_transfer:"
           "stream_tags=language:stream_disposition=attached_pic:stream_side_data=dv_profile:"
           "frame=stream_index:frame_side_data=side_data_type,vdr_rpu_profile,bl_video_full_range_flag",
           "-of", "json", url]
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        data = json.loads(out.stdout or "{}")
    except (subprocess.TimeoutExpired, ValueError):
        return None
    streams = data.get("streams") or []
    audio = [s for s in streams if s.get("codec_type") == "audio"]
    video = [s for s in streams if s.get("codec_type") == "video"
             and not s.get("disposition", {}).get("attached_pic")]
    for stream in video:
        stream["dovi_p5"] = is_dovi_p5(stream, data.get("frames") or [])
    try:
        duration = float((data.get("format") or {}).get("duration") or 0)
    except ValueError:
        duration = 0
    return {"duration": int(duration), "audio": audio, "video": video}


def pick_audio(audio):
    """The English track when one is tagged, else the first."""
    for s in audio:
        if ((s.get("tags") or {}).get("language") or "").lower() in ("eng", "en", "english"):
            return s
    return audio[0] if audio else None


def stop_process(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def end_session(reason):
    global session
    s = session
    session = None
    if s:
        stop_process(s["proc"])
        shutil.rmtree(s["dir"], ignore_errors=True)
        log("session ended (%s)" % reason)


def dovi_options(mode, w, h):
    """Reshape Profile 5 on the GPU before encoding ordinary PQ or SDR."""
    inputs = ["-init_hw_device", "vaapi=va:/dev/dri/renderD128", "-init_hw_device",
              "opencl=ocl@va", "-filter_hw_device", "ocl", "-hwaccel", "vaapi",
              "-hwaccel_device", "va", "-hwaccel_output_format", "vaapi"]
    filters = []
    if mode == "compat":
        filters.append("scale_vaapi=w=%d:h=%d:format=p010le" % (w, h))
        target = "format=nv12:t=bt709:m=bt709:p=bt709"
        encoder = ["-c:v", "h264_vaapi", "-b:v", "6M", "-maxrate", "8M", "-bufsize", "12M"]
    else:
        target = "format=p010le:t=smpte2084:m=bt2020:p=bt2020:tonemap=none"
        # The N150 needs its low-power HEVC encoder to sustain UHD in real time.
        encoder = ["-c:v", "hevc_vaapi", "-low_power", "1", "-compression_level", "1",
                   "-bf", "0", "-b:v", "17M", "-maxrate", "24M", "-bufsize", "34M"]
    filters += [
        "setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc",
        "hwmap=derive_device=opencl:mode=read",
        "tonemap_opencl=apply_dovi=1:range=tv:" + target,
        "hwmap=derive_device=vaapi:reverse=1", "format=vaapi",
    ]
    return inputs, ["-vf", ",".join(filters)] + encoder + [
        "-g", "48", "-force_key_frames", "expr:gte(t,n_forced*2)"]


def video_options(video, mode):
    """Return input options and output options. Keep HEVC UHD and compatible AVC intact."""
    codec = video.get("codec_name")
    width = video.get("width") or 1920
    height = video.get("height") or 1080
    avc = codec == "h264" and width <= 1920 and height <= 1080 and video.get("pix_fmt") == "yuv420p"
    if mode == "copy" and (avc or codec == "hevc") and not video.get("dovi_p5"):
        return [], ["-c:v", "copy"]

    ratio = min(1920 / width, 1080 / height, 1)
    w = max(2, round(width * ratio / 2) * 2)
    h = max(2, round(height * ratio / 2) * 2)
    if video.get("dovi_p5"):
        return dovi_options(mode, w, h)
    if QSV:
        inputs = ["-init_hw_device", "vaapi=va:/dev/dri/renderD128", "-init_hw_device",
                  "qsv=qs@va", "-filter_hw_device", "qs"]
        if codec in ("h264", "hevc", "av1", "vp9", "mpeg2video") and video.get("pix_fmt") in (
                "yuv420p", "yuv420p10le") and not (codec == "h264" and video["pix_fmt"] == "yuv420p10le"):
            inputs += ["-hwaccel", "qsv", "-hwaccel_device", "qs", "-hwaccel_output_format", "qsv"]
            filters = "vpp_qsv=w=%d:h=%d:format=nv12" % (w, h)
            if video.get("color_transfer") in ("smpte2084", "arib-std-b67"):
                filters += ":tonemap=1"
        else:
            filters = "scale=%d:%d,format=nv12,hwupload=extra_hw_frames=32" % (w, h)
        encoder = ["-vf", filters, "-c:v", "h264_qsv", "-preset", "faster",
                   "-g", "24", "-forced_idr", "1"]
    else:
        inputs = []
        encoder = ["-vf", "scale=%d:%d,format=yuv420p" % (w, h), "-c:v", "libx264", "-preset", "ultrafast"]
    return inputs, encoder + ["-b:v", "6M", "-maxrate", "8M", "-bufsize", "12M",
                              "-force_key_frames", "expr:gte(t,n_forced*2)"]


def start_session(url, ss, mode):
    live = mode == "live"
    if live:
        # One continuous MPEG-TS request. A separate probe would open a second live stream.
        ss = 0
        duration = 0
        inputs = ["-analyzeduration", "3000000", "-probesize", "4000000"]
        output = ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy",
                  "-c:a", "aac", "-ac", "2", "-ar", "48000", "-b:a", "192k"]
        audio = "auto"
    else:
        info = probe(url)
        if not info or not info["video"]:
            return None, "the movie could not be read"
        duration = info["duration"]
        video = info["video"][0]
        track = pick_audio(info["audio"])
        if video["dovi_p5"] and not QSV:
            return None, "Dolby Vision Profile 5 requires GPU conversion"
        inputs, output = video_options(video, mode)
        if "copy" not in output and not video["dovi_p5"]:
            mode = "compat"
        inputs += ["-readrate", "1", "-readrate_initial_burst", "90"]
        if ss:
            inputs += ["-ss", str(ss)]
        output += ["-map", "0:%d" % video["index"]]
        audio = track.get("codec_name") if track else "none"
        if track:
            output += ["-map", "0:%d" % track["index"], "-ar", "48000"]
            if mode == "compat":
                output += ["-c:a", "aac", "-b:a", "192k", "-ac", "2"]
            else:
                output += ["-c:a", "ac3", "-b:a", "448k"]
                if (track.get("channels") or 2) > 6:
                    output += ["-ac", "6"]
    sid = secrets.token_hex(16)
    folder = os.path.join(WORK, sid)
    # Read ahead once, then pace reads at playback speed instead of downloading the
    # entire title at line rate. The EVENT timeline stays valid until the session ends.
    cmd = ["ffmpeg", "-nostdin", "-loglevel", "error", "-user_agent", UA,
           "-protocol_whitelist", PROTOCOLS, "-rw_timeout", "15000000",
           "-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "5",
           "-reconnect_on_http_error", "5xx", "-reconnect_max_retries", "3"]
    cmd += inputs + ["-i", url] + output
    # Roku detects multiplexed AC3 in MPEG-TS. It reported no audio in fMP4.
    playlist = os.path.join(folder, "index.m3u8")
    cmd += ["-avoid_negative_ts", "make_zero", "-f", "hls", "-hls_segment_type", "mpegts"]
    if live:
        cmd += ["-hls_time", "2", "-hls_list_size", "8", "-hls_flags", "delete_segments+temp_file"]
    else:
        # Frequent keyframes make a local Roku seek land closer to its target.
        segment_seconds = "2" if mode == "compat" else "4"
        cmd += ["-hls_time", segment_seconds, "-hls_playlist_type", "event", "-hls_flags", "temp_file"]
    cmd += ["-hls_segment_filename",
            os.path.join(folder, "seg%05d.ts"), playlist]
    os.makedirs(folder)
    # ffmpeg errors may contain a redirected URL. Never collect them or block on a full pipe.
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        shutil.rmtree(folder, ignore_errors=True)
        return None, "could not start the converter"
    deadline = time.monotonic() + READY_TIMEOUT
    while time.monotonic() < deadline:
        try:
            with open(playlist, encoding="utf-8") as f:
                body = f.read()
        except FileNotFoundError:
            body = ""
        status = proc.poll()
        if status in (None, 0) and (body.count("#EXTINF") >= READY_SEGMENTS or
                                     (status == 0 and "#EXTINF" in body)):
            session = {"id": sid, "proc": proc, "dir": folder, "last": time.monotonic()}
            log("session started at %ss (%s)" % (ss, mode))
            return session, {"playlist": "/s/%s/index.m3u8" % sid, "duration": duration,
                             "offset": ss, "audio": audio, "mode": mode, "sid": sid}
        if status is not None:
            break
        time.sleep(0.15)
    stop_process(proc)
    shutil.rmtree(folder, ignore_errors=True)
    log("conversion failed or timed out (%s)" % mode)
    return None, "the conversion failed"


TYPES = {".m3u8": "application/vnd.apple.mpegurl", ".ts": "video/mp2t"}


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # never log request lines: they hold provider URLs
        pass

    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_text_json(self, code, text):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def keyed(self, q):
        return bool(KEY) and hmac.compare_digest(q.get("key", [""])[0].encode(), KEY.encode())

    def do_GET(self):
        global session
        parts = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(parts.query)
        path = parts.path
        if path == "/health":
            return self.send_json(200, {"ok": True, "busy": session is not None})
        if path == "/start":
            if not self.keyed(q):
                return self.send_json(403, {"error": "key"})
            url = q.get("u", [""])[0]
            try:
                target = urllib.parse.urlsplit(url)
            except ValueError:
                return self.send_json(400, {"error": "invalid address"})
            if target.scheme not in ("http", "https") or blocked_host(target.hostname):
                return self.send_json(400, {"error": "address not allowed"})
            try:
                ss = max(0, int(float(q.get("ss", ["0"])[0])))
            except (ValueError, OverflowError):
                ss = 0
            mode = q.get("mode", ["copy"])[0]
            if mode not in ("copy", "compat", "live"):
                return self.send_json(400, {"error": "invalid mode"})
            with lock:
                end_session("replaced")
                s, out = start_session(url, ss, mode)
                if s is None:
                    return self.send_json(502, {"error": out})
                session = s
            try:
                return self.send_json(200, out)
            except OSError:
                with lock:
                    if session is s:
                        end_session("disconnected")
                return
        if path in ("/index", "/search"):
            if not self.keyed(q):
                return self.send_json(403, {"error": "key"})
            base = q.get("u", [""])[0]
            if urllib.parse.urlsplit(base).scheme not in ("http", "https"):
                return self.send_json(400, {"error": "invalid address"})
            if path == "/index":
                return self.send_json(200, catalogs.status(base))
            try:
                limit = int(q.get("limit", ["200"])[0])
            except ValueError:
                limit = 200
            return self.send_text_json(200, catalogs.search(base, q.get("q", [""])[0], limit))
        if path in ("/ping", "/stop"):
            if not self.keyed(q):
                return self.send_json(403, {"error": "key"})
            sid = q.get("sid", [""])[0]
            with lock:
                if path == "/ping":
                    if not session or sid != session["id"]:
                        return self.send_json(404, {"ok": False})
                    session["last"] = time.monotonic()
                elif session and (not sid or sid == session["id"]):
                    end_session("stopped")
            return self.send_json(200, {"ok": True})
        if path.startswith("/s/"):
            bits = path.split("/")
            s = session
            if len(bits) != 4 or s is None or bits[2] != s["id"]:
                return self.send_json(404, {"error": "no such session"})
            name = bits[3]
            ext = os.path.splitext(name)[1]
            if "/" in name or ".." in name or ext not in TYPES:
                return self.send_json(404, {"error": "no such file"})
            fp = os.path.join(s["dir"], name)
            s["last"] = time.monotonic()
            try:
                with open(fp, "rb") as f:
                    body = f.read()
            except OSError:
                return self.send_json(404, {"error": "not ready"})
            if ext == ".m3u8":
                if s["proc"].poll() not in (None, 0):
                    return self.send_json(502, {"error": "conversion interrupted"})
                if b"#EXT-X-PLAYLIST-TYPE:EVENT" in body:
                    body = body.replace(b"#EXTM3U\n", b"#EXTM3U\n#EXT-X-START:TIME-OFFSET=0.0,PRECISE=YES\n", 1)
            self.send_response(200)
            self.send_header("Content-Type", TYPES[ext])
            self.send_header("Content-Length", str(len(body)))
            if ext == ".m3u8":
                self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_json(404, {"error": "not found"})


def reaper():
    while True:
        time.sleep(5)
        with lock:
            s = session
            if s and time.monotonic() - s["last"] > IDLE:
                end_session("idle")


def main():
    if len(KEY) < 16:
        sys.exit("RELAY_KEY must be set (16+ characters)")
    os.makedirs(WORK, exist_ok=True)
    for name in os.listdir(WORK):
        if len(name) in (16, 32) and all(c in "0123456789abcdef" for c in name):
            shutil.rmtree(os.path.join(WORK, name), ignore_errors=True)
    threading.Thread(target=reaper, daemon=True).start()
    server = http.server.ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    log("audio relay on port %d" % PORT)
    server.serve_forever()


if __name__ == "__main__":
    main()
