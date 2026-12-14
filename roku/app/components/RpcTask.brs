sub init()
    m.top.functionName = "doRequest"
end sub

' Sends the request and sets `response` once. Never logs the URL: proxy and RPC bodies can carry
' stream addresses with provider credentials.
sub doRequest()
    req = m.top.request
    out = { id: req.id, ok: false }
    port = CreateObject("roMessagePort")
    xfer = CreateObject("roUrlTransfer")
    xfer.SetMessagePort(port)
    xfer.SetUrl(req.url)
    xfer.RetainBodyOnError(true)
    xfer.EnableEncodings(true)
    if LCase(Left(req.url, 6)) = "https:" then
        xfer.SetCertificatesFile("common:/certs/ca-bundle.crt")
        xfer.InitClientCertificates()
    end if
    if tsStr(req.auth) <> "" then xfer.AddHeader("Authorization", req.auth)
    xfer.AddHeader("Accept", "application/json")

    if req.method = "POST" then
        xfer.AddHeader("Content-Type", "application/json")
        started = xfer.AsyncPostFromString(req.body)
    else
        started = xfer.AsyncGetToString()
    end if
    if not started then
        out.error = { code: "network", message: "Can't reach the server" }
        m.top.response = out
        return
    end if

    timeout = tsNum(req.timeoutMs)
    if timeout <= 0 then timeout = 20000
    while true
        msg = wait(timeout, port)
        if msg = invalid then
            xfer.AsyncCancel()
            out.error = { code: "timeout", message: "The server took too long to answer" }
            exit while
        end if
        if type(msg) = "roUrlEvent" and msg.GetInt() = 1 then
            status = msg.GetResponseCode()
            text = msg.GetString()
            body = invalid
            if text <> "" then body = ParseJson(text)
            if status >= 200 and status < 300 then
                out.ok = true
                out.data = body
            else
                if body = invalid then body = text
                out.error = tsHttpError(status, body, msg.GetFailureReason())
            end if
            exit while
        end if
    end while
    m.top.response = out
end sub
