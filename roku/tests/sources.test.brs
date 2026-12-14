' @libs: Util.brs Strings.brs Sources.brs
' Tests for lib/Sources.brs: address checks and normalisation (ported from the desktop's
' src/features/sources/lib/validate.ts), field validation, smart input, and the text the Sources
' screens show.

sub Main()
    t = newTest()

    ' --- src_checkUrl (checkHttpUrl) ---
    eqJson(t, "url adds scheme", src_checkUrl("example.com/list.m3u"), { ok: true, url: "http://example.com/list.m3u" })
    eqJson(t, "url keeps https", src_checkUrl("  https://Example.com:8443/a?b=c  "), { ok: true, url: "https://Example.com:8443/a?b=c" })
    eqJson(t, "url repairs one slash", src_checkUrl("http:/host.tv/x"), { ok: true, url: "http://host.tv/x" })
    eq(t, "url empty", src_checkUrl("   ").error, "required")
    eq(t, "url space in host", src_checkUrl("http://my provider.com/x").error, "urlSpaces")
    eq(t, "url line break", src_checkUrl("http://a.com" + Chr(10) + "http://b.com").error, "urlSpaces")
    eq(t, "url ftp", src_checkUrl("ftp://host/x").error, "urlScheme")
    eq(t, "url bad port", src_checkUrl("http://host:99999/").error, "urlInvalid")
    eq(t, "url no host", src_checkUrl("http://:8080/path").error, "urlInvalid")
    ' Extra slashes after a web scheme are ignored, as browsers do.
    eqJson(t, "url extra slashes", src_checkUrl("http:///host.tv/x"), { ok: true, url: "http://host.tv/x" })
    ok(t, "url with user info", src_checkUrl("http://u:p@host.tv/list.m3u").ok)
    ok(t, "url space in path ok", src_checkUrl("http://host.tv/my list.m3u").ok)
    ok(t, "url ipv6", src_checkUrl("http://[::1]:8080/x").ok)

    ' --- Xtream server ---
    eqJson(t, "xtream strips player_api", src_normalizeXtreamServer("http://Host.TV:8080/player_api.php?username=a"), { ok: true, url: "http://host.tv:8080" })
    eqJson(t, "xtream strips get.php", src_normalizeXtreamServer("host.tv/get.php"), { ok: true, url: "http://host.tv" })
    eqJson(t, "xtream keeps prefix", src_normalizeXtreamServer("https://host.tv:443/panel/"), { ok: true, url: "https://host.tv/panel" })
    eqJson(t, "xtream strips xmltv", src_normalizeXtreamServer("http://host.tv:80/xmltv.php"), { ok: true, url: "http://host.tv" })
    eq(t, "xtream bad", src_normalizeXtreamServer("").error, "required")

    link = src_parseXtreamLink("http://host.tv:8080/get.php?username=me%40x&password=p+w%26d&type=m3u_plus&output=ts")
    eqJson(t, "xtream link", link, { password: "p w&d", server: "http://host.tv:8080", username: "me@x" })
    link = src_parseXtreamLink("host.tv/player_api.php?password=pw&username=u")
    eq(t, "api link server", link.server, "http://host.tv")
    isInvalid(t, "link without password", src_parseXtreamLink("http://h/get.php?username=u"))
    isInvalid(t, "link empty password", src_parseXtreamLink("http://h/get.php?username=u&password="))
    isInvalid(t, "plain playlist", src_parseXtreamLink("http://h/list.m3u?username=u&password=p"))

    ' --- Stalker ---
    eqJson(t, "portal trims", src_normalizePortal(" http://portal.tv:8080/c/?x=1#f "), { ok: true, url: "http://portal.tv:8080/c" })
    eqJson(t, "portal adds scheme", src_normalizePortal("portal.tv/stalker_portal/"), { ok: true, url: "http://portal.tv/stalker_portal" })
    eq(t, "mac colons", src_normalizeMac("00:1a:79:12:34:5f"), "00:1A:79:12:34:5F")
    eq(t, "mac bare", src_normalizeMac("001A7912345F"), "00:1A:79:12:34:5F")
    eq(t, "mac hyphens", src_normalizeMac("00-1A-79-12-34-5F"), "00:1A:79:12:34:5F")
    eq(t, "mac dots spaces", src_normalizeMac("001a.7912 345f"), "00:1A:79:12:34:5F")
    eq(t, "mac short", src_normalizeMac("00:1A:79:12:34"), "")
    eq(t, "mac not hex", src_normalizeMac("00:1A:79:12:34:5G"), "")
    ok(t, "infomir", src_hasInfomirOui("00:1a:79:aa:bb:cc"))
    ok(t, "not infomir", not src_hasInfomirOui("AA:1A:79:aa:bb:cc"))

    ' --- names and hosts ---
    eq(t, "name from file", src_suggestName("http://host.tv/lists/My%20Sports.m3u8"), "My Sports")
    eq(t, "name generic stem", src_suggestName("http://www.host.tv:8080/get.php?username=a"), "host.tv")
    eq(t, "name portal", src_suggestName("http://portal.tv/c/"), "portal.tv")
    eq(t, "name no scheme", src_suggestName("iptv.example.org"), "iptv.example.org")
    eq(t, "name plus stays", src_suggestName("http://h.tv/a+b.m3u"), "a+b")
    eq(t, "host", src_displayHost("http://user:pw@Host.TV:8080/x?password=1"), "host.tv:8080")
    eq(t, "source host", src_sourceHost({ type: "xtream", server: "http://h.tv:81" }), "h.tv:81")

    ' --- masking ---
    eq(t, "mask password", src_maskUrl("http://h/get.php?username=me&password=secret&type=m3u"), "http://h/get.php?username=me&password=•••&type=m3u")
    eq(t, "mask user info", src_maskUrl("http://me:pw@h.tv/list.m3u"), "http://•••@h.tv/list.m3u")
    eq(t, "mask nothing", src_maskUrl("http://h.tv/list.m3u"), "http://h.tv/list.m3u")
    pw = src_fields("xtream")[2]
    eq(t, "password field", pw.id, "password")
    ok(t, "password secure", pw.secure)
    eq(t, "password shown as dots", src_fieldDisplay(pw, "abc"), "••••••")
    eq(t, "empty required", src_fieldDisplay(pw, ""), "Required")
    eq(t, "empty name", src_fieldDisplay(src_fields("m3u").Peek(), ""), "Named after the address")

    ' --- fields ---
    ids = []
    for each f in src_fields("m3u")
        ids.Push(f.id)
    end for
    eq(t, "m3u fields", u_join(ids, ","), "url,epgUrl,userAgent,name")
    ids = []
    for each f in src_fields("stalker")
        ids.Push(f.id)
    end for
    eq(t, "stalker fields", u_join(ids, ","), "portal,mac,name")
    eq(t, "demo fields", src_fields("demo").Count(), 1)
    for each kind in ["m3u", "xtream", "stalker"]
        for each f in src_fields(kind)
            ok(t, "label " + f.id, Left(f.label, 6) <> "field.")
            ok(t, "hint " + f.id, Left(f.hint, 10) <> "fieldHint.")
        end for
    end for

    ' --- validation ---
    r = src_validate("xtream", { server: "http://h.tv:8080/player_api.php", username: " me ", password: " pw" + Chr(10), name: "" })
    ok(t, "xtream valid", r.ok)
    eq(t, "xtream server", r.values.server, "http://h.tv:8080")
    eq(t, "xtream user trimmed", r.values.username, "me")
    eq(t, "xtream password keeps spaces", r.values.password, " pw")
    eq(t, "xtream name from server", r.values.name, "h.tv")
    r = src_validate("xtream", { server: "", username: "", password: "" })
    ok(t, "xtream empty invalid", not r.ok)
    eq(t, "xtream errors", r.errors.server + "," + r.errors.username + "," + r.errors.password, "required,required,required")
    r = src_validate("stalker", { portal: "portal.tv/c/", mac: "001a79123456", name: "Living room" })
    ok(t, "stalker valid", r.ok)
    eq(t, "stalker mac", r.values.mac, "00:1A:79:12:34:56")
    eq(t, "stalker portal", r.values.portal, "http://portal.tv/c")
    eq(t, "stalker name kept", r.values.name, "Living room")
    eq(t, "stalker no warning", r.warnings.Count(), 0)
    r = src_validate("stalker", { portal: "portal.tv", mac: "AA:BB:CC:DD:EE:FF" })
    ok(t, "other oui still valid", r.ok)
    eq(t, "other oui warns", r.warnings.mac, "macOui")
    r = src_validate("stalker", { portal: "portal.tv", mac: "12:34" })
    eq(t, "bad mac", r.errors.mac, "mac")
    r = src_validate("m3u", { url: "host.tv/tv.m3u", epgUrl: "", userAgent: "" })
    ok(t, "m3u valid", r.ok)
    eq(t, "m3u url", r.values.url, "http://host.tv/tv.m3u")
    eq(t, "m3u name", r.values.name, "tv")
    r = src_validate("m3u", { url: "http://h/x.m3u", epgUrl: "not a url at all" })
    eq(t, "m3u bad epg", r.errors.epgUrl, "urlSpaces")
    r = src_validate("m3u", { url: "http://h/x.m3u", userAgent: "a" + Chr(9) + "b" })
    eq(t, "m3u bad agent", r.errors.userAgent, "headerValue")
    r = src_validate("m3u", { url: "http://h/x.m3u", name: String(121, "a") })
    eq(t, "name too long", r.errors.name, "nameLong")
    r = src_validate("m3u", { url: "http://example.com/" + String(1100, "p") })
    eq(t, "url too long", r.errors.url, "tooLong")
    r = src_validate("m3u", { url: "http://example.com/a.m3u", userAgent: String(201, "u") })
    eq(t, "user agent too long", r.errors.userAgent, "tooLong")
    r = src_validate("xtream", { server: "http://example.com", username: "u", password: String(300, "p") })
    eq(t, "password too long", r.errors.password, "tooLong")
    ok(t, "too long has text", src_errorMessage("tooLong") <> "")
    eq(t, "save failed: full count", src_saveFailedText(false), src_t("fix.full"))
    eq(t, "save failed: storage", src_saveFailedText(true), src_t("fix.storage"))
    r = src_validate("demo", { name: "" })
    ok(t, "demo valid", r.ok)
    eq(t, "demo name", r.values.name, "Demo")
    ok(t, "messages exist", Left(src_errorMessage("mac"), 4) <> "err.")
    ok(t, "warning exists", Left(src_warningMessage("macOui"), 5) <> "warn.")

    ' --- needs sync ---
    before = { type: "xtream", server: "http://h", username: "u", password: "p", name: "A" }
    ok(t, "rename needs no sync", not src_needsSync(before, u_merge(before, { name: "B" })))
    ok(t, "new password syncs", src_needsSync(before, u_merge(before, { password: "q" })))
    ok(t, "new source syncs", src_needsSync(invalid, before))
    m3u = { type: "m3u", url: "http://h/a.m3u", epgUrl: "", userAgent: "" }
    ok(t, "guide url needs no sync", not src_needsSync(m3u, u_merge(m3u, { epgUrl: "http://h/g.xml" })))
    ok(t, "agent syncs", src_needsSync(m3u, u_merge(m3u, { userAgent: "VLC" })))

    ' --- smart input ---
    s = src_smartInput("xtream", "server", "http://h.tv:8080/get.php?username=u&password=p&type=m3u")
    eqJson(t, "smart xtream", s, { kind: "xtream", password: "p", server: "http://h.tv:8080", username: "u" })
    s = src_smartInput("m3u", "url", "http://h.tv/get.php?username=u&password=p")
    eq(t, "smart m3u offers xtream", s.kind, "xtream")
    eqJson(t, "smart plain", src_smartInput("m3u", "url", " http://h.tv/a.m3u "), { kind: "value", value: "http://h.tv/a.m3u" })
    eqJson(t, "smart mac", src_smartInput("stalker", "mac", "001a79abcdef"), { kind: "value", value: "00:1A:79:AB:CD:EF" })
    eqJson(t, "smart partial mac", src_smartInput("stalker", "mac", "00:1a:79:ab"), { kind: "value", value: "00:1A:79:AB" })
    eqJson(t, "smart password", src_smartInput("xtream", "password", " p w "), { kind: "value", value: " p w " })
    eq(t, "mac keyboard start", src_keyboardStart("mac", ""), "00:1A:79:")
    eq(t, "mac keyboard keeps", src_keyboardStart("mac", "AA"), "AA")
    eq(t, "other keyboard start", src_keyboardStart("url", ""), "")

    ' --- what screens show ---
    eq(t, "count", src_formatCount(1234567), "1,234,567")
    eq(t, "count small", src_formatCount(999), "999")
    eq(t, "count string", src_formatCount("12000"), "12,000")
    eq(t, "counts", src_countsText({ live: 1204, movie: 1, series: 0 }), "1,204 channels · 1 movie")
    eq(t, "counts none", src_countsText({}), "Not loaded yet")
    eq(t, "counts series", src_countsText({ series: 210 }), "210 series")
    now = 1800000000
    eq(t, "age never", src_ageText(0, now), "Never updated")
    eq(t, "age now", src_ageText(now - 10, now), "Updated just now")
    eq(t, "age min", src_ageText(now - 600, now), "Updated 10 min ago")
    eq(t, "age hours", src_ageText(now - 7300, now), "Updated 2 h ago")
    eq(t, "age yesterday", src_ageText(now - 90000, now), "Updated yesterday")
    eq(t, "age days", src_ageText(now - 86400 * 5, now), "Updated 5 days ago")

    a = src_accountInfo({}, now)
    eq(t, "account none", a.tone, "muted")
    a = src_accountInfo({ status: "Active", expires: 0, maxConnections: 2, activeConnections: 1 }, now)
    eq(t, "account active", u_join(a.lines, "|"), "Active|Never expires|1 of 2 connections in use")
    eq(t, "account ok", a.tone, "ok")
    a = src_accountInfo({ status: "Expired", expires: now - 86400 }, now)
    eq(t, "account expired", a.tone, "bad")
    ok(t, "account expired text", Left(a.lines[1], 8) = "Expired ")
    a = src_accountInfo({ status: "Active", expires: now + 3 * 86400 + 60 }, now)
    eq(t, "account soon", a.tone, "warn")
    ok(t, "account soon text", Instr(1, a.lines[1], "in 3 days") > 0)
    a = src_accountInfo({ status: "active", expires: now + 100 * 86400 }, now)
    eq(t, "account later", a.tone, "ok")
    eq(t, "account status capitalised", a.lines[0], "Active")
    ok(t, "account date", Left(a.lines[1], 8) = "Expires ")
    ok(t, "xtream has account", src_hasAccount("xtream"))
    ok(t, "m3u has none", not src_hasAccount("m3u"))

    eq(t, "progress of", src_progressText({ stage: "live", done: 1200, total: 5000 }), "Live channels: 1,200 of 5,000")
    eq(t, "progress count", src_progressText({ stage: "movie", done: 300, total: 0 }), "Movies: 300")
    eq(t, "progress connect", src_progressText({ stage: "connect" }), "Connecting...")
    eq(t, "progress unknown", src_progressText({ stage: "mystery" }), "Connecting...")
    eq(t, "fraction live half", src_progressFraction({ stage: "live", done: 50, total: 100 }), 0.25)
    eq(t, "fraction index", src_progressFraction({ stage: "index", done: 0, total: 0 }), 0.95)
    eq(t, "fraction unknown", src_progressFraction({ stage: "error" }), 0)

    eq(t, "error xtream auth", src_errorFor("xtream", "auth", "h"), src_t("fix.xtream.auth"))
    eq(t, "error stalker auth", src_errorFor("stalker", "auth", "h"), src_t("fix.stalker.auth"))
    ok(t, "error network names host", Instr(1, src_errorFor("m3u", "network", "h.tv:8080"), "h.tv:8080") > 0)
    eq(t, "error m3u 404", src_errorFor("m3u", "notFound", ""), src_t("fix.m3u.notFound"))
    eq(t, "error generic", src_errorFor("m3u", "expired", ""), str_errorText("expired"))
    eq(t, "field for auth", src_fieldForError("xtream", "auth"), "username")
    eq(t, "field for stalker auth", src_fieldForError("stalker", "auth"), "mac")
    eq(t, "field for network", src_fieldForError("m3u", "network"), "url")
    eq(t, "field for expired", src_fieldForError("xtream", "expired"), "")

    ' --- list focus and codes ---
    eq(t, "keep by id", src_keepIndex(["a", "b", "c"], 1, ["x", "b"], 3), 1)
    eq(t, "keep clamps", src_keepIndex(["a", "b", "c"], 2, ["a"], 2), 1)
    eq(t, "code", src_codeFromUuid("00000000-0000-0000-0000-000000000000"), "000000")
    code = src_codeFromUuid("4493f7e9-0132-4fd3-919c-bf31945b5e5a")
    eq(t, "code length", Len(code), 6)
    eq(t, "code digits", CreateObject("roRegex", "^[0-9]{6}$", "").IsMatch(code), true)

    ' --- strings ---
    eq(t, "type label", src_typeLabel("xtream"), "Xtream Codes")
    eq(t, "falls back to str_t", src_t("common.cancel"), "Cancel")
    for each key in src_strings()
        ok(t, "string " + key, src_strings()[key] <> "")
    end for

    finish(t)
end sub
