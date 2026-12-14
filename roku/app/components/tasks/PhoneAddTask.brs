' "Add from phone" web server (owner: sources). A small HTTP/1.1 server on roStreamSocket: one
' listening socket on port 8888 and up to 8 client connections, all on one message port. Each
' connection is read until its request is complete, answered from lib/SourcesWeb.brs, and closed.
' Requests outside /{code} count as wrong guesses; after src_maxWrongCodes() of them the server
' closes (error "locked"). Logs only events and counts: never paths (they hold the code), form
' values, URLs, user names, passwords or MACs.

sub init()
    m.top.functionName = "pat_run"
end sub

function pat_port() as integer
    return 8888
end function

sub pat_run()
    m.port = CreateObject("roMessagePort")
    m.top.observeField("shutdown", m.port)
    m.clock = CreateObject("roTimespan")
    m.conns = {}
    m.wrong = 0
    m.sid = 0

    ip = pat_lanAddress()
    if ip = "" then
        m.top.error = "noNetwork"
        return
    end if
    m.server = pat_listen()
    if m.server = invalid then
        return
    end if
    m.code = src_codeFromUuid(CreateObject("roDeviceInfo").GetRandomUUID())
    address = "http://" + ip + ":" + pat_port().ToStr() + "/" + m.code
    m.top.address = address
    qr = qr_encode(address)
    if qr <> invalid then m.top.qr = qr
    print "PhoneAddTask: listening"

    while not pat_stopping()
        msg = wait(1000, m.port)
        if type(msg) = "roSocketEvent" then
            pat_onSocket(msg.getSocketID())
        else if type(msg) = "roSGNodeEvent" then
            if msg.getField() = "shutdown" and msg.getData() = true then exit while
        end if
        pat_dropIdle()
        if m.wrong >= src_maxWrongCodes() then
            print "PhoneAddTask: too many wrong codes, closing"
            m.top.error = "locked"
            exit while
        end if
    end while
    pat_closeAll()
    print "PhoneAddTask: stopped"
end sub

function pat_stopping() as boolean
    if m.top.shutdown = true then return true
    return LCase(u_str(m.top.control)) = "stop"
end function

' The TV's IPv4 address on the local network, or "".
function pat_lanAddress() as string
    di = CreateObject("roDeviceInfo")
    addrs = di.GetIPAddrs()
    if type(addrs) = "roAssociativeArray" then
        for each k in addrs
            ip = u_str(addrs[k])
            if pat_isIpv4(ip) then return ip
        end for
    end if
    info = di.GetConnectionInfo()
    if type(info) = "roAssociativeArray" then
        ip = u_str(info.ip)
        if pat_isIpv4(ip) then return ip
    end if
    return ""
end function

function pat_isIpv4(ip as string) as boolean
    re = CreateObject("roRegex", "^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$", "")
    return re.IsMatch(ip) and ip <> "0.0.0.0"
end function

' The listening socket, or invalid with m.top.error set. A screen opened right after another
' closed can find the port still held for a moment, so it tries for about three seconds.
function pat_listen() as dynamic
    for attempt = 1 to 10
        sock = CreateObject("roStreamSocket")
        if sock = invalid then
            m.top.error = "unsupported"
            return invalid
        end if
        addr = CreateObject("roSocketAddress")
        addr.setPort(pat_port())
        sock.setMessagePort(m.port)
        sock.setReuseAddr(true)
        if sock.setAddress(addr) then
            sock.notifyReadable(true)
            if sock.listen(8) and sock.eOK() then return sock
        end if
        sock.close()
        if pat_stopping() then exit for
        sleep(300)
    end for
    print "PhoneAddTask: couldn't listen"
    m.top.error = "portBusy"
    return invalid
end function

sub pat_onSocket(id as integer)
    if id = m.server.getID() then
        if m.server.isReadable() then pat_accept()
        return
    end if
    key = id.ToStr()
    c = m.conns.Lookup(key)
    if type(c) <> "roAssociativeArray" then return
    if not pat_read(c) then pat_drop(key)
end sub

sub pat_accept()
    client = m.server.accept()
    if client = invalid then return
    if m.conns.Count() >= 8 then
        client.close()
        return
    end if
    client.setMessagePort(m.port)
    client.notifyReadable(true)
    m.conns[client.getID().ToStr()] = { sock: client, buf: CreateObject("roByteArray"), headEnd: -1, head: invalid, since: m.clock.TotalMilliseconds() }
end sub

' Reads what has arrived and answers once the request is complete. false when the connection is
' done (answered, closed by the phone, or broken).
function pat_read(c as object) as boolean
    sock = c.sock
    n = sock.getCountRCVBuf()
    if n <= 0 then return false
    chunk = CreateObject("roByteArray")
    chunk[n - 1] = 0
    got = sock.receive(chunk, 0, n)
    if got <= 0 then return false
    buf = c.buf
    for i = 0 to got - 1
        buf.Push(chunk[i])
    end for
    if c.headEnd < 0 then
        c.headEnd = src_headEnd(buf)
        if c.headEnd < 0 then
            if buf.Count() > src_maxHead() then
                pat_send(sock, src_response(431, "text/plain; charset=utf-8", ""))
                return false
            end if
            return true
        end if
        c.head = src_parseHead(pat_text(buf, 0, c.headEnd))
        if c.head = invalid then
            pat_send(sock, src_response(400, "text/plain; charset=utf-8", ""))
            return false
        end if
        if c.head.contentLength > src_maxBody() then
            pat_send(sock, src_response(413, "text/plain; charset=utf-8", ""))
            return false
        end if
    end if
    if buf.Count() - c.headEnd < c.head.contentLength then return true
    body = pat_text(buf, c.headEnd, c.headEnd + c.head.contentLength)
    pat_send(sock, pat_answer(c.head, body))
    return false
end function

' The response to a complete request.
function pat_answer(head as object, body as string) as string
    route = src_route(head.method, head.path, m.code)
    if route = "form" then return src_html(200, src_pageForm({}, {}, {}))
    if route = "sent" then return src_html(200, src_pageSent())
    if route = "status" then return src_statusJson(pat_status())
    if route = "submit" then return pat_submit(body)
    if route = "favicon" then return src_response(404, "", "")
    if route = "badMethod" then return src_response(405, "text/plain; charset=utf-8", "", { Allow: "GET, POST" })
    m.wrong = m.wrong + 1
    return src_html(404, src_pageGone())
end function

' A form post: a valid one goes to the screen (`submitted`) and the phone to the Sent page; an
' invalid one gets the form back with what to fix.
function pat_submit(body as string) as string
    fields = src_parseForm(body)
    r = src_checkSubmission(fields)
    if not r.ok then
        print "PhoneAddTask: form had "; r.errors.Count(); " problems"
        return src_html(200, src_pageForm(u_merge(fields, { type: r.type }), r.errors, r.warnings))
    end if
    m.sid = m.sid + 1
    out = u_copy(r.values)
    out.type = r.type
    out.converted = r.converted
    out.sid = m.sid
    m.top.submitted = out
    print "PhoneAddTask: received a "; r.type; " source"
    return src_redirect("/" + m.code + "/sent")
end function

' What the TV said about the latest submission; "received" until the screen answers for it.
function pat_status() as object
    s = m.top.status
    if type(s) = "roAssociativeArray" and m.sid > 0 and u_num(s.sid) = m.sid then return s
    if m.sid = 0 then return { state: "waiting", text: src_w("status.waiting") }
    return { state: "received", text: src_w("status.waiting") }
end function

' Bytes [from, to) of a buffer as text.
function pat_text(buf as object, from as integer, upTo as integer) as string
    part = CreateObject("roByteArray")
    for i = from to upTo - 1
        part.Push(buf[i])
    end for
    return part.ToAsciiString()
end function

' Sends a whole response, then closes the connection.
sub pat_send(sock as object, text as string)
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(text)
    total = bytes.Count()
    sent = 0
    tries = 0
    while sent < total and tries < 300
        n = sock.send(bytes, sent, total - sent)
        if n > 0 then
            sent = sent + n
        else
            if not sock.eOK() and not sock.eAgain() and not sock.eWouldBlock() then exit while
            tries = tries + 1
            sleep(10)
        end if
    end while
    sock.close()
end sub

' Closes connections that sent nothing complete for 15 seconds.
sub pat_dropIdle()
    now = m.clock.TotalMilliseconds()
    stale = []
    for each key in m.conns
        if now - m.conns[key].since > 15000 then stale.Push(key)
    end for
    for each key in stale
        pat_drop(key)
    end for
end sub

sub pat_drop(key as string)
    c = m.conns.Lookup(key)
    if type(c) = "roAssociativeArray" then c.sock.close()
    m.conns.Delete(key)
end sub

sub pat_closeAll()
    keys = []
    for each key in m.conns
        keys.Push(key)
    end for
    for each key in keys
        pat_drop(key)
    end for
    if m.server <> invalid then m.server.close()
    m.server = invalid
end sub
