' @libs: Util.brs Theme.brs Strings.brs
' Tests for lib/Theme.brs and lib/Strings.brs.

sub Main()
    t = newTest()

    ' --- theme ---
    accents = th_accents()
    eq(t, "seven accents", accents.Count(), 7)
    ids = []
    for each a in accents
        ids.Push(a.id)
        ok(t, "accent colour shape " + a.id, Len(a.color) = 10 and Left(a.color, 2) = "0x")
        ok(t, "accent fg shape " + a.id, Len(a.fg) = 10)
    end for
    eq(t, "accent order", u_join(ids, ","), "amber,teal,violet,rose,lime,sky,coral")
    eq(t, "unknown accent is amber", th_accent("nope").id, "amber")
    c = th_colors()
    eq(t, "default accent", c.accent, "0x6FE7D8FF")
    eq(t, "bg token", c.bg, "0x0B111BFF")
    eq(t, "scrim token", c.scrim, "0x040810B8")
    eq(t, "plate token", c.plate, "0xEEF1F5FF")
    for each key in ["bg", "surface", "surface2", "surface3", "selected", "edge", "fg", "fgMuted", "fgSubtle", "accent", "accentFg", "danger", "success", "live", "scrim"]
        ok(t, "token " + key, c.Lookup(key) <> invalid)
    end for

    g = CreateObject("roSGNode", "Node")
    g.addFields({ accent: "amber" })
    m.global = g
    eq(t, "global accent applied", th_colors().accent, "0xF5B544FF")
    eq(t, "global accent fg", th_colors().accentFg, "0x1B1204FF")
    m.global = invalid

    eq(t, "font body", th_fontSize("body"), 26)
    eq(t, "font display", th_fontSize("display"), 60)
    eq(t, "font caption", th_fontSize("caption"), 22)
    lay = th_layout()
    eq(t, "safe x", lay.safeX, 96)
    ok(t, "content right of rail", lay.contentX > lay.railCollapsed)
    eq(t, "icon path", th_icon("home"), "pkg:/images/icons/home.png")

    ' --- strings ---
    eq(t, "lookup", str_t("common.retry"), "Try again")
    eq(t, "missing key shows key", str_t("nope.nothing"), "nope.nothing")
    eq(t, "fill", str_f("sync.updating", { name: "Home" }), "Updating Home...")
    eq(t, "fill number", str_fill("{n} items", { n: 3 }), "3 items")
    for each code in ["network", "auth", "expired", "notFound", "format", "unsupported", "parse", "storage", "limit", "gzip"]
        text = str_errorText(code)
        ok(t, "error text " + code, text <> "" and text <> str_errorText("unknown"))
    end for
    eq(t, "unknown error", str_errorText("weird"), str_errorText("unknown"))
    eq(t, "errorOf", str_errorOf({ code: "auth", message: "x" }), str_errorText("auth"))
    eq(t, "errorOf invalid", str_errorOf(invalid), str_errorText("unknown"))
    for each key in ["nav.home", "nav.live", "nav.guide", "nav.movies", "nav.series", "nav.search", "nav.library", "nav.sources", "nav.settings"]
        ok(t, "nav label " + key, str_t(key) <> key)
    end for

    finish(t)
end sub
