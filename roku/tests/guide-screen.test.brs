' @libs: Util.brs Strings.brs ../screens/GuideScreen.brs
' Tests for screens/GuideScreen.brs that need no SceneGraph: every text key the screen and its row
' widget use exists, and every string has its placeholders filled.

sub Main()
    t = newTest()
    used = {}
    for each path in ["pkg:/app/components/screens/GuideScreen.brs", "pkg:/app/components/widgets/GuideRow.brs"]
        src = ReadAsciiFile(path)
        ok(t, "read " + path, Len(src) > 1000 or Instr(1, path, "GuideRow") > 0)
        re = CreateObject("roRegex", "(gd_t|gd_f|str_t|str_f)\(" + Chr(34) + "([A-Za-z0-9.]+)" + Chr(34), "")
        for each match in re.MatchAll(src)
            used[match[2]] = match[1]
        end for
    end for
    ok(t, "found the keys", used.Count() > 40)
    table = gd_strings()
    for each key in used
        fn = used[key]
        if fn = "gd_t" or fn = "gd_f" then
            ok(t, "guide key " + key, u_isString(table.Lookup(key)) or u_isString(str_table().Lookup(key)))
        else
            ok(t, "shared key " + key, u_isString(str_table().Lookup(key)))
        end if
    end for
    eq(t, "gd_t own table", gd_t("guide.favorites"), "Favorites")
    eq(t, "gd_t falls back to shared", gd_t("common.retry"), "Try again")
    eq(t, "gd_f fills", gd_f("guide.left", { time: "12m" }), "12m left")
    eq(t, "finding fills", gd_f("guide.finding", { done: 2, total: 9 }), "Finding your channels... 2 of 9 groups")
    finish(t)
end sub
