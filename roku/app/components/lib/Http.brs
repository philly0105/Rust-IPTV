' Http.brs (prefix http_): blocking HTTP for worker tasks (CatalogTask, EpgTask, PhoneAddTask
' never needs it). roUrlTransfer only works off the render thread, so never call these from a
' screen. Needs Util.brs. Never logs URLs: they carry provider credentials.
'
' opts (all optional): { headers: { name: value }, userAgent, timeoutMs (default 20000),
'   method: "GET" | "POST", body (string, for POST), contentType }
'
'   http_get(url, opts)            -> { ok, status, body, error }
'   http_getJson(url, opts)        -> { ok, status, data, error }   (error.code "format" when the
'                                     body isn't JSON)
'   http_download(url, path, opts) -> { ok, status, error }         (body written to a file, for
'                                     big M3U and XMLTV downloads; parse it in chunks)
' error is { code, message } with the codes of design.md (network, auth, notFound, limit...).

function http_get(url as string, opts = invalid as dynamic) as object
    return http_run(url, "", u_aa(opts))
end function

function http_getJson(url as string, opts = invalid as dynamic) as object
    res = http_run(url, "", u_aa(opts))
    out = { ok: res.ok, status: res.status, data: invalid, error: res.error }
    if not res.ok then return out
    data = ParseJson(res.body)
    if data = invalid then
        out.ok = false
        out.error = { code: "format", message: "not JSON" }
        return out
    end if
    out.data = data
    return out
end function

function http_download(url as string, path as string, opts = invalid as dynamic) as object
    res = http_run(url, path, u_aa(opts))
    return { ok: res.ok, status: res.status, error: res.error }
end function

' One request: to a string, or to a file when `path` is set.
function http_run(url as string, path as string, opts as object) as object
    out = { ok: false, status: 0, body: "", error: invalid }
    port = CreateObject("roMessagePort")
    xfer = CreateObject("roUrlTransfer")
    xfer.SetMessagePort(port)
    xfer.SetUrl(url)
    xfer.RetainBodyOnError(true)
    xfer.EnableEncodings(true)
    if LCase(Left(url, 6)) = "https:" then
        xfer.SetCertificatesFile("common:/certs/ca-bundle.crt")
        xfer.InitClientCertificates()
    end if
    ua = u_str(opts.userAgent)
    if ua <> "" then xfer.AddHeader("User-Agent", ua)
    headers = u_aa(opts.headers)
    for each name in headers
        value = u_text(headers[name])
        if value <> "" then xfer.AddHeader(name, value)
    end for

    method = UCase(u_str(opts.method))
    if method = "POST" then
        contentType = u_str(opts.contentType)
        if contentType = "" then contentType = "application/x-www-form-urlencoded"
        xfer.AddHeader("Content-Type", contentType)
        started = xfer.AsyncPostFromString(u_str(opts.body))
    else if path <> "" then
        started = xfer.AsyncGetToFile(path)
    else
        started = xfer.AsyncGetToString()
    end if
    if not started then
        out.error = { code: "network", message: "request not started" }
        return out
    end if

    timeout = u_num(opts.timeoutMs)
    if timeout <= 0 then timeout = 20000
    while true
        msg = wait(timeout, port)
        if msg = invalid then
            xfer.AsyncCancel()
            out.error = { code: "network", message: "timed out" }
            return out
        end if
        if type(msg) = "roUrlEvent" and msg.GetInt() = 1 then
            out.status = msg.GetResponseCode()
            if path = "" then out.body = msg.GetString()
            if out.status >= 200 and out.status < 300 then
                out.ok = true
            else
                out.error = http_errorFor(out.status, msg.GetFailureReason())
            end if
            return out
        end if
    end while
    return out
end function

' The error for a failed request: status 0 or below means no answer (curl's failure reason goes
' in the message; it never holds the URL).
function http_errorFor(status as integer, failure as string) as object
    if status <= 0 then
        msg = "no answer"
        if failure <> "" then msg = msg + ": " + failure
        return { code: "network", message: msg }
    end if
    if status = 401 or status = 403 then return { code: "auth", message: "HTTP " + status.ToStr() }
    if status = 404 or status = 410 then return { code: "notFound", message: "HTTP " + status.ToStr() }
    if status = 429 then return { code: "limit", message: "HTTP 429" }
    return { code: "network", message: "HTTP " + status.ToStr() }
end function

' A query string from an associative array, values encoded, keys in the order given by `keys`.
function http_query(params as object, keys as object) as string
    out = ""
    for each k in keys
        v = params.Lookup(k)
        if v <> invalid then
            if out <> "" then out = out + "&"
            out = out + k + "=" + u_encode(u_text(v))
        end if
    end for
    return out
end function
