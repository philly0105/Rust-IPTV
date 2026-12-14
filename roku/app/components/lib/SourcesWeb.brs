' SourcesWeb.brs (prefix src_, owner: sources): the "Add from phone" web form that PhoneAddTask
' serves on the TV's network address. HTTP request parsing, routing, form decoding and checking
' (src_validate in Sources.brs), and the pages. Pure: PhoneAddTask owns the sockets, and
' tests/sources-web.test.brs runs this in the interpreter. Needs Util.brs, Strings.brs and
' Sources.brs.
'
' Every page lives under /{code}, a random six-digit code that is part of the address the TV
' shows, so a phone needs the TV's screen to reach the form:
'   GET  /{code}         the form            POST /{code}   a submission (303 to /{code}/sent,
'   GET  /{code}/sent    "Sent to your TV"                  or the form again with its errors)
'   GET  /{code}/status  JSON { state, text }: what the TV is doing with the submission
' Anything else is a 404 that counts as a wrong guess (PhoneAddTask closes after
' src_maxWrongCodes() of them). Nothing here logs what was typed.

function src_maxWrongCodes() as integer
    return 10
end function

' Bytes the server reads before it answers 413 / 431.
function src_maxBody() as integer
    return 16384
end function

function src_maxHead() as integer
    return 8192
end function

' The fields the phone form sends.
function src_formFields() as object
    return ["type", "name", "url", "epgUrl", "userAgent", "server", "username", "password", "portal", "mac"]
end function

' ---- HTTP --------------------------------------------------------------------------------------

' The byte index just past the "\r\n\r\n" that ends a request's head, or -1 while it hasn't come.
function src_headEnd(bytes as object) as integer
    n = bytes.Count()
    for i = 3 to n - 1
        if bytes[i] = 10 and bytes[i - 1] = 13 and bytes[i - 2] = 10 and bytes[i - 3] = 13 then return i + 1
    end for
    return -1
end function

' A request head ("POST /123456 HTTP/1.1\r\nHost: ...\r\n\r\n") as
' { method, path, query, headers: { lowercase name: value }, contentLength }, or invalid when it
' isn't HTTP/1.x or its Content-Length is bad.
function src_parseHead(text as string) as dynamic
    lines = text.Split(Chr(13) + Chr(10))
    if lines.Count() = 0 then return invalid
    first = lines[0].Split(" ")
    if first.Count() <> 3 then return invalid
    if Left(first[2], 7) <> "HTTP/1." then return invalid
    method = UCase(first[0])
    target = first[1]
    if Left(target, 1) <> "/" then return invalid
    path = target
    query = ""
    q = Instr(1, target, "?")
    if q > 0 then
        path = Left(target, q - 1)
        query = Mid(target, q + 1)
    end if
    headers = {}
    for i = 1 to lines.Count() - 1
        line = lines[i]
        c = Instr(1, line, ":")
        if c > 1 then headers[LCase(Left(line, c - 1).Trim())] = Mid(line, c + 1).Trim()
    end for
    length = 0
    cl = headers.Lookup("content-length")
    if u_isString(cl) then
        if cl = "" or Len(cl) > 9 then return invalid
        for i = 1 to Len(cl)
            if Instr(1, "0123456789", Mid(cl, i, 1)) = 0 then return invalid
        end for
        length = Val(cl, 10)
    end if
    return { method: method, path: path, query: query, headers: headers, contentLength: length }
end function

' Which page a request is for: "form", "submit", "sent", "status", "favicon", "badMethod" or
' "notFound" (a wrong code or an unknown path).
function src_route(method as string, path as string, code as string) as string
    if path = "/favicon.ico" or path = "/apple-touch-icon.png" or path = "/apple-touch-icon-precomposed.png" then return "favicon"
    base = "/" + code
    if path = base or path = base + "/" then
        if method = "GET" or method = "HEAD" then return "form"
        if method = "POST" then return "submit"
        return "badMethod"
    end if
    if path = base + "/sent" or path = base + "/status" then
        if method <> "GET" and method <> "HEAD" then return "badMethod"
        return Mid(path, Len(base) + 2)
    end if
    return "notFound"
end function

' An application/x-www-form-urlencoded body as { field: value } for the form's fields (others are
' ignored; the first value of a field wins).
function src_parseForm(body as string) as object
    known = {}
    for each f in src_formFields()
        known[LCase(f)] = f
    end for
    out = {}
    if body = "" then return out
    for each p in body.Split("&")
        if p <> "" then
            eqAt = Instr(1, p, "=")
            if eqAt > 0 then
                k = u_decode(Left(p, eqAt - 1))
                v = u_decode(Mid(p, eqAt + 1))
            else
                k = u_decode(p)
                v = ""
            end if
            name = known.Lookup(LCase(k))
            if u_isString(name) and not out.DoesExist(name) then out[name] = v
        end if
    end for
    return out
end function

' A phone submission checked like the editor's Save. An M3U "playlist" that is really an Xtream
' link becomes an Xtream account. ->
'   { ok, type, values (normalised), errors, warnings, converted (true when it became Xtream) }
function src_checkSubmission(fields as object) as object
    t = LCase(u_str(fields.Lookup("type")))
    known = false
    for each a in src_addableTypes()
        if a = t then known = true
    end for
    if not known then t = "m3u"
    input = u_copy(fields)
    converted = false
    if t = "m3u" then
        link = src_parseXtreamLink(u_str(input.url))
        if link <> invalid then
            t = "xtream"
            input.server = link.server
            input.username = link.username
            input.password = link.password
            converted = true
        end if
    else if t = "xtream" then
        link = src_parseXtreamLink(u_str(input.server))
        if link <> invalid then
            input.server = link.server
            if u_str(input.username).Trim() = "" then input.username = link.username
            if u_str(input.password) = "" then input.password = link.password
        end if
    end if
    res = src_validate(t, input)
    res.type = t
    res.converted = converted
    return res
end function

' A complete HTTP/1.1 response with the headers every page gets: no caching, no sniffing, no
' framing, no referrer, and the connection closed after it. `extra` adds headers ({ Location }).
function src_response(status as integer, contentType as string, body as string, extra = invalid as dynamic) as string
    crlf = Chr(13) + Chr(10)
    out = "HTTP/1.1 " + status.ToStr() + " " + src_reason(status) + crlf
    if contentType <> "" then out = out + "Content-Type: " + contentType + crlf
    out = out + "Content-Length: " + u_byteLen(body).ToStr() + crlf
    out = out + "Cache-Control: no-store" + crlf
    out = out + "X-Content-Type-Options: nosniff" + crlf
    out = out + "X-Frame-Options: DENY" + crlf
    out = out + "Referrer-Policy: no-referrer" + crlf
    if type(extra) = "roAssociativeArray" then
        for each k in extra
            out = out + k + ": " + u_text(extra[k]) + crlf
        end for
    end if
    out = out + "Connection: close" + crlf + crlf
    return out + body
end function

function src_reason(status as integer) as string
    if status = 200 then return "OK"
    if status = 204 then return "No Content"
    if status = 303 then return "See Other"
    if status = 400 then return "Bad Request"
    if status = 404 then return "Not Found"
    if status = 405 then return "Method Not Allowed"
    if status = 413 then return "Payload Too Large"
    if status = 431 then return "Request Header Fields Too Large"
    if status = 503 then return "Service Unavailable"
    return "Error"
end function

function src_html(status as integer, body as string) as string
    return src_response(status, "text/html; charset=utf-8", body)
end function

function src_redirect(location as string) as string
    return src_response(303, "text/plain; charset=utf-8", "", { Location: location })
end function

' The /status answer: { state: "waiting" | "received" | "syncing" | "done" | "error", text }.
function src_statusJson(status as dynamic) as string
    s = u_aa(status)
    state = u_str(s.state)
    if state = "" then state = "waiting"
    text = u_str(s.text)
    if text = "" then text = src_w("status.waiting")
    return src_response(200, "application/json; charset=utf-8", FormatJson({ state: state, text: text }))
end function

' ---- pages -------------------------------------------------------------------------------------

function src_webStrings() as object
    if m.srcWebStrings <> invalid then return m.srcWebStrings
    m.srcWebStrings = {
        "title": "Add a source to your TV",
        "lead": "Fill this in and tap Send to TV. Your TV adds the source and loads its channels.",
        "type": "What does your provider give you?",
        "send": "Send to TV",
        "optional": "optional",
        "fix": "Some details need fixing:",
        "sentTitle": "Sent to your TV",
        "sentLead": "Watch the TV: it is loading the source now. This page follows along.",
        "another": "Add another source",
        "fixAgain": "Fix and send again",
        "lost": "The TV closed the form. Open Add from phone on the TV again for a new code.",
        "goneTitle": "This link has expired",
        "goneLead": "Open Add from phone on your TV and scan the new code.",
        "privacy": "This form only works while Add from phone is open on your TV. What you type goes straight to the TV.",
        "status.waiting": "Waiting for the TV...",
        "noscript": "Keep this page open, then check the TV."
    }
    return m.srcWebStrings
end function

function src_w(key as string) as string
    v = src_webStrings().Lookup(key)
    if u_isString(v) then return v
    return key
end function

' Text for HTML: & < > " ' escaped.
function src_esc(text as string) as string
    return text.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace(Chr(34), "&quot;").Replace("'", "&#39;")
end function

function src_pageStyle() as string
    css = [
        "<style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#0C1320;color:#E3E7EE;font:16px/1.45 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}",
        "main{max-width:520px;margin:0 auto;padding:24px 16px 48px}h1{font-size:24px;line-height:1.2;margin:8px 0 6px}p{color:#A9B3C5;margin:0 0 20px}",
        ".brand{display:inline-block;color:#1B1204;background:#F5B544;border-radius:8px;padding:2px 10px;font-weight:700;font-size:14px}",
        "fieldset{border:0;padding:0;margin:0 0 20px;display:grid;gap:8px}legend{font-weight:600;margin-bottom:8px;padding:0}",
        ".t{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:2px solid #252F40;border-radius:12px;background:#121A29}",
        ".t:has(input:checked){border-color:#F5B544;background:#182131}.t input{margin:4px 0 0;width:20px;height:20px;accent-color:#F5B544}",
        ".t b{display:block}.t span{color:#A9B3C5;font-size:14px}",
        ".sec{display:none}form:has(#t-m3u:checked) .s-m3u,form:has(#t-xtream:checked) .s-xtream,form:has(#t-stalker:checked) .s-stalker{display:block}",
        "@supports not selector(:has(a)){.sec{display:block}}",
        "label.f{display:block;margin:0 0 16px}label.f span{display:block;font-weight:600;margin-bottom:6px}label.f em{font-style:normal;font-weight:400;color:#8F9AB0}",
        "input.i{width:100%;font:inherit;color:inherit;background:#182131;border:2px solid #252F40;border-radius:10px;padding:12px}input.i:focus{outline:none;border-color:#F5B544}",
        ".bad input.i{border-color:#FF7A7A}.m{display:block;font-size:14px;margin-top:6px;color:#FF7A7A}.w{color:#F5B544}",
        ".note{background:#182131;border-left:4px solid #FF7A7A;border-radius:8px;padding:12px 14px;margin:0 0 20px}",
        "button,.b{display:block;width:100%;text-align:center;text-decoration:none;font:inherit;font-weight:700;padding:14px;border:0;border-radius:12px;background:#F5B544;color:#1B1204;margin-top:8px}",
        ".b2{background:#202A3C;color:#E3E7EE}small{display:block;color:#8F9AB0;margin-top:20px}",
        ".st{background:#121A29;border:2px solid #252F40;border-radius:12px;padding:16px;margin:0 0 16px;font-weight:600}.st.done{border-color:#4FD49B}.st.error{border-color:#FF7A7A}",
        "</style>"
    ]
    return u_join(css, "")
end function

function src_pageShell(title as string, body as string) as string
    return "<!doctype html><html lang=" + Chr(34) + "en" + Chr(34) + "><head><meta charset=" + Chr(34) + "utf-8" + Chr(34) + "><meta name=" + Chr(34) + "viewport" + Chr(34) + " content=" + Chr(34) + "width=device-width,initial-scale=1" + Chr(34) + "><meta name=" + Chr(34) + "robots" + Chr(34) + " content=" + Chr(34) + "noindex" + Chr(34) + "><title>" + src_esc(title) + "</title>" + src_pageStyle() + "</head><body><main><span class=" + Chr(34) + "brand" + Chr(34) + ">Tsrust IPTV</span>" + body + "</main></body></html>"
end function

' The form, with `values` filled back in and `errors` ({ field: errorKey }) shown under their
' fields after a failed submission.
function src_pageForm(values as object, errors as object, warnings as object) as string
    q = Chr(34)
    v = u_aa(values)
    t = LCase(u_str(v.type))
    if t <> "xtream" and t <> "stalker" then t = "m3u"
    body = "<h1>" + src_esc(src_w("title")) + "</h1><p>" + src_esc(src_w("lead")) + "</p>"
    if u_aa(errors).Count() > 0 then body = body + "<div class=" + q + "note" + q + " role=" + q + "alert" + q + ">" + src_esc(src_w("fix")) + " " + src_esc(src_t("editor.checkFields")) + "</div>"
    body = body + "<form method=" + q + "post" + q + " autocomplete=" + q + "off" + q + "><fieldset><legend>" + src_esc(src_w("type")) + "</legend>"
    for each a in src_addableTypes()
        checked = ""
        if a = t then checked = " checked"
        body = body + "<label class=" + q + "t" + q + "><input type=" + q + "radio" + q + " name=" + q + "type" + q + " id=" + q + "t-" + a + q + " value=" + q + a + q + checked + "><div><b>" + src_esc(src_typeLabel(a)) + "</b><span>" + src_esc(src_t("typeHint." + a)) + "</span></div></label>"
    end for
    body = body + "</fieldset>"
    for each a in src_addableTypes()
        body = body + "<div class=" + q + "sec s-" + a + q + ">"
        for each f in src_fields(a)
            if f.id <> "name" then body = body + src_formField(f, v, errors, warnings)
        end for
        body = body + "</div>"
    end for
    body = body + src_formField(src_fields("m3u").Peek(), v, errors, warnings)
    body = body + "<button type=" + q + "submit" + q + ">" + src_esc(src_w("send")) + "</button></form><small>" + src_esc(src_w("privacy")) + "</small>"
    return src_pageShell(src_w("title"), body)
end function

function src_formField(f as object, values as object, errors as object, warnings as object) as string
    q = Chr(34)
    inputType = "text"
    mode = ""
    if f.secure then inputType = "password"
    if f.kind = "url" then
        inputType = "url"
        mode = " inputmode=" + q + "url" + q
    end if
    err = u_aa(errors).Lookup(f.id)
    warn = u_aa(warnings).Lookup(f.id)
    cls = "f"
    if u_isString(err) then cls = "f bad"
    label = src_esc(f.label)
    if f.optional then label = label + " <em>" + src_esc(src_w("optional")) + "</em>"
    out = "<label class=" + q + cls + q + "><span>" + label + "</span><input class=" + q + "i" + q + " type=" + q + inputType + q + " name=" + q + f.id + q + mode
    out = out + " value=" + q + src_esc(u_str(u_aa(values).Lookup(f.id))) + q
    out = out + " autocapitalize=" + q + "off" + q + " autocorrect=" + q + "off" + q + " spellcheck=" + q + "false" + q
    if f.id = "name" then out = out + " maxlength=" + q + "120" + q
    out = out + " placeholder=" + q + src_esc(src_fieldPlaceholder(f.id)) + q + ">"
    if u_isString(err) then
        out = out + "<span class=" + q + "m" + q + ">" + src_esc(src_errorMessage(err)) + "</span>"
    else if u_isString(warn) then
        out = out + "<span class=" + q + "m w" + q + ">" + src_esc(src_warningMessage(warn)) + "</span>"
    end if
    return out + "</label>"
end function

function src_fieldPlaceholder(id as string) as string
    if id = "url" then return "http://example.com/playlist.m3u"
    if id = "epgUrl" then return "http://example.com/guide.xml"
    if id = "server" then return "http://example.com:8080"
    if id = "portal" then return "http://example.com/c/"
    if id = "mac" then return "00:1A:79:12:34:56"
    return ""
end function

' "Sent to your TV": follows /status until the TV says done or error.
function src_pageSent() as string
    q = Chr(34)
    body = "<h1>" + src_esc(src_w("sentTitle")) + "</h1><p>" + src_esc(src_w("sentLead")) + "</p>"
    body = body + "<div id=" + q + "st" + q + " class=" + q + "st" + q + " role=" + q + "status" + q + " aria-live=" + q + "polite" + q + ">" + src_esc(src_w("status.waiting")) + "</div>"
    body = body + "<noscript><p>" + src_esc(src_w("noscript")) + "</p></noscript>"
    body = body + "<a class=" + q + "b b2" + q + " id=" + q + "fx" + q + " href=" + q + "javascript:history.back()" + q + " hidden>" + src_esc(src_w("fixAgain")) + "</a>"
    body = body + "<a class=" + q + "b b2" + q + " id=" + q + "an" + q + " href=" + q + "./" + q + " hidden>" + src_esc(src_w("another")) + "</a>"
    body = body + "<script>(function(){var s=document.getElementById('st'),fx=document.getElementById('fx'),an=document.getElementById('an');"
    body = body + "function tick(){fetch('status',{cache:'no-store'}).then(function(r){if(!r.ok)throw 0;return r.json()}).then(function(j){s.textContent=j.text;s.className='st '+j.state;"
    body = body + "if(j.state==='done'){an.hidden=false;an.setAttribute('href',location.pathname.replace(/\/sent$/,''));return}"
    body = body + "if(j.state==='error'){fx.hidden=false;return}setTimeout(tick,1500)}).catch(function(){s.textContent=" + FormatJson(src_w("lost")) + ";s.className='st error'})}tick()})()</script>"
    return src_pageShell(src_w("sentTitle"), body)
end function

' What a wrong code or an old link gets.
function src_pageGone() as string
    body = "<h1>" + src_esc(src_w("goneTitle")) + "</h1><p>" + src_esc(src_w("goneLead")) + "</p>"
    return src_pageShell(src_w("goneTitle"), body)
end function
