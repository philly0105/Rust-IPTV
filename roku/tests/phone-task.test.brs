' @libs: Util.brs Strings.brs Sources.brs SourcesWeb.brs Qr.brs ../tasks/PhoneAddTask.brs
' Tests for tasks/PhoneAddTask.brs: how a connection's bytes become a request and an answer, with
' a fake socket (the interpreter has no roStreamSocket) and a fake m.top.

sub Main()
    t = newTest()
    m.top = { submitted: invalid, status: invalid, shutdown: false, control: "run" }
    m.code = "482913"
    m.wrong = 0
    m.sid = 0
    crlf = Chr(13) + Chr(10)

    ' --- the form ---
    c = fakeConn("GET /482913 HTTP/1.1" + crlf + "Host: tv" + crlf + crlf)
    ok(t, "form answered", not pat_read(c))
    out = sentText(c)
    ok(t, "form 200", Left(out, 15) = "HTTP/1.1 200 OK")
    ok(t, "form html", Instr(1, out, "<form method=" + Chr(34) + "post" + Chr(34)) > 0)
    ok(t, "closed", c.sock.closed)

    ' --- a post in two pieces ---
    body = "type=xtream&server=http%3A%2F%2Fh.tv%3A8080%2Fget.php&username=me&password=s3cret&name="
    c = fakeConn("POST /482913 HTTP/1.1" + crlf + "Content-Type: application/x-www-form-urlencoded" + crlf + "Content-Length: " + Len(body).ToStr() + crlf + crlf + Left(body, 20))
    ok(t, "waits for the body", pat_read(c))
    eq(t, "nothing sent yet", sentText(c), "")
    feed(c, Mid(body, 21))
    ok(t, "post answered", not pat_read(c))
    out = sentText(c)
    ok(t, "post redirects", Left(out, 22) = "HTTP/1.1 303 See Other")
    ok(t, "to sent", Instr(1, out, "Location: /482913/sent" + crlf) > 0)
    s = m.top.submitted
    ok(t, "submitted", type(s) = "roAssociativeArray")
    eq(t, "submitted type", s.type, "xtream")
    eq(t, "submitted server", s.server, "http://h.tv:8080")
    eq(t, "submitted user", s.username, "me")
    eq(t, "submitted password", s.password, "s3cret")
    eq(t, "submitted name", s.name, "h.tv")
    eq(t, "submitted sid", s.sid, 1)

    ' --- status follows the screen ---
    st = jsonBody(answer("GET /482913/status HTTP/1.1" + crlf + crlf))
    eq(t, "status before the TV answers", st.state, "received")
    m.top.status = { sid: 1, state: "syncing", text: "Live channels: 10" }
    st = jsonBody(answer("GET /482913/status HTTP/1.1" + crlf + crlf))
    eq(t, "status syncing", st.state, "syncing")
    eq(t, "status text", st.text, "Live channels: 10")
    m.top.status = { sid: 0, state: "done", text: "old" }
    st = jsonBody(answer("GET /482913/status HTTP/1.1" + crlf + crlf))
    eq(t, "an older answer doesn't count", st.state, "received")

    ' --- a post with mistakes gets the form back ---
    m.top.submitted = invalid
    bad = "type=stalker&portal=&mac=12"
    out = answer("POST /482913 HTTP/1.1" + crlf + "Content-Length: " + Len(bad).ToStr() + crlf + crlf + bad)
    ok(t, "bad post 200", Left(out, 15) = "HTTP/1.1 200 OK")
    ok(t, "bad post shows errors", Instr(1, out, src_esc(src_errorMessage("mac"))) > 0)
    ok(t, "bad post keeps type", Instr(1, out, "value=" + Chr(34) + "stalker" + Chr(34) + " checked") > 0)
    isInvalid(t, "nothing submitted", m.top.submitted)

    ' --- wrong codes and bad requests ---
    out = answer("GET /111111 HTTP/1.1" + crlf + crlf)
    ok(t, "wrong code 404", Left(out, 22) = "HTTP/1.1 404 Not Found")
    eq(t, "wrong code counted", m.wrong, 1)
    out = answer("GET /favicon.ico HTTP/1.1" + crlf + crlf)
    ok(t, "favicon 404", Left(out, 12) = "HTTP/1.1 404")
    eq(t, "favicon not counted", m.wrong, 1)
    out = answer("DELETE /482913 HTTP/1.1" + crlf + crlf)
    ok(t, "method 405", Left(out, 12) = "HTTP/1.1 405")
    out = answer("POST /482913 HTTP/1.1" + crlf + "Content-Length: 999999" + crlf + crlf)
    ok(t, "too big 413", Left(out, 12) = "HTTP/1.1 413")
    out = answer("garbage" + crlf + crlf)
    ok(t, "garbage 400", Left(out, 12) = "HTTP/1.1 400")
    c = fakeConn("GET /482913 HTTP/1.1" + crlf + "X: " + String(9000, "a"))
    ok(t, "endless head answered", not pat_read(c))
    ok(t, "endless head 431", Left(sentText(c), 12) = "HTTP/1.1 431")
    empty = fakeConn("")
    ok(t, "closed by phone", not pat_read(empty))

    ' --- helpers ---
    ok(t, "ipv4", pat_isIpv4("192.168.1.60"))
    ok(t, "not ipv4", not pat_isIpv4("fe80::1"))
    ok(t, "not zero", not pat_isIpv4("0.0.0.0"))
    ok(t, "stopping on shutdown", not pat_stopping())
    m.top.shutdown = true
    ok(t, "stops", pat_stopping())

    finish(t)
end sub

' A connection whose socket holds `text`, as pat_accept makes them.
function fakeConn(text as string) as object
    sock = {
        inbox: CreateObject("roByteArray"),
        at: 0,
        sent: CreateObject("roByteArray"),
        closed: false,
        getCountRCVBuf: function() as integer
            return m.inbox.Count() - m.at
        end function,
        receive: function(buf as object, start as integer, length as integer) as integer
            for i = 0 to length - 1
                buf[start + i] = m.inbox[m.at + i]
            end for
            m.at = m.at + length
            return length
        end function,
        send: function(bytes as object, start as integer, length as integer) as integer
            for i = start to start + length - 1
                m.sent.Push(bytes[i])
            end for
            return length
        end function,
        close: sub()
            m.closed = true
        end sub,
        eOK: function() as boolean
            return true
        end function,
        eAgain: function() as boolean
            return false
        end function,
        eWouldBlock: function() as boolean
            return false
        end function
    }
    c = { sock: sock, buf: CreateObject("roByteArray"), headEnd: -1, head: invalid, since: 0 }
    feed(c, text)
    return c
end function

sub feed(c as object, text as string)
    more = CreateObject("roByteArray")
    more.FromAsciiString(text)
    for each b in more
        c.sock.inbox.Push(b)
    end for
end sub

function sentText(c as object) as string
    return c.sock.sent.ToAsciiString()
end function

' The response a whole request gets.
function answer(request as string) as string
    c = fakeConn(request)
    pat_read(c)
    return sentText(c)
end function

function jsonBody(response as string) as object
    at = Instr(1, response, Chr(13) + Chr(10) + Chr(13) + Chr(10))
    v = ParseJson(Mid(response, at + 4))
    if type(v) <> "roAssociativeArray" then return {}
    return v
end function
