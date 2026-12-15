' @libs: Util.brs Model.brs Cache.brs Search.brs
' Tests for lib/Search.brs: normalisation, the index file, matching tiers, ranking, the substring
' fallback, per-kind limits and Recently added, against tests/fixtures/search-catalog.json.

sub Main()
    t = newTest()
    fixture = ParseJson(ReadAsciiFile("pkg:/tests/fixtures/search-catalog.json"))
    fx = { id: "fx", type: "m3u", name: "Fixture" }
    fx2 = { id: "fx2", type: "m3u", name: "Fixture 2" }
    writeCatalog("fx", fixture.fx)
    writeCatalog("fx2", fixture.fx2)

    ' --- normalisation ---
    eq(t, "normalize punctuation", srch_normalize("  Léon: The  Professional! "), "leon the professional")
    eq(t, "normalize capitals with accents", srch_normalize("TF1 SÉRIES"), "tf1 series")
    eq(t, "normalize plus", srch_normalize("Canal+ Sport"), "canal sport")
    eq(t, "normalize ligatures", srch_normalize("ÆON Flux Straße"), "aeon flux strasse")
    eq(t, "normalize pipe tag", srch_normalize("UK | BBC News"), "uk bbc news")
    eq(t, "normalize unicode dash", srch_normalize("Doctor Who – Specials"), "doctor who specials")
    eq(t, "normalize keeps other scripts", srch_normalize("Первый канал"), "первый канал")
    eq(t, "normalize empty", srch_normalize(" !! "), "")
    eq(t, "fold keeps tabs and breaks", srch_fold("A" + Chr(9) + "B!" + Chr(10) + "c"), "a" + Chr(9) + "b " + Chr(10) + "c")

    ' --- index lines ---
    ok(t, "separator start", srch_isSeparator("##### UK NEWS #####"))
    ok(t, "separator end", srch_isSeparator("SPORTS ====="))
    ok(t, "not separator", not srch_isSeparator("C# Weekly"))
    eq(t, "index line", srch_indexLine("live", { id: 7, name: "ESPN HD" }, 1), "live" + Chr(9) + "7" + Chr(9) + "1" + Chr(9) + "ESPN HD")
    eq(t, "index line strips tabs", srch_indexLine("movie", { id: "a", name: "A" + Chr(9) + "B" }, 0), "movie" + Chr(9) + "a" + Chr(9) + "0" + Chr(9) + "A B")
    eq(t, "index line no id", srch_indexLine("movie", { id: "", name: "A" }, 0), "")
    eq(t, "index line tab in id", srch_indexLine("movie", { id: "a" + Chr(9), name: "A" }, 0), "")
    eq(t, "index line separator", srch_indexLine("live", { id: "x", name: "#### X ####" }, 0), "")
    eqJson(t, "parse line", srch_parseLine("series" + Chr(9) + "s|1" + Chr(9) + "3" + Chr(9) + "A: B"), { groupIndex: 3, id: "s|1", kind: "series", name: "A: B" })
    isInvalid(t, "parse bad line", srch_parseLine("live" + Chr(9) + "x"))

    ' --- writeIndex ---
    res = srch_writeIndex(fx)
    eq(t, "index ok", res.ok, true)
    eq(t, "index lines (separator left out)", res.data.lines, 19)
    lines = cache_readText("fx", "search.txt").Split(Chr(10))
    eq(t, "index first line", lines[0], "live" + Chr(9) + "l1" + Chr(9) + "0" + Chr(9) + "BBC One HD")
    eq(t, "index movie group index", lines[14], "movie" + Chr(9) + "m5" + Chr(9) + "1" + Chr(9) + "Toy Story")
    recent = ParseJson(cache_readText("fx", "recent.json"))
    eqJson(t, "recent movies newest first", idsOf(recent.movie), ["m5", "m6", "m2", "m3", "m1"])
    eq(t, "recent keeps group index", recent.movie[0].groupIndex, 1)
    eqJson(t, "recent series", idsOf(recent.series), ["s2", "s1"])
    res = srch_writeIndex(fx2)
    eq(t, "index fx2", res.data.lines, 3)

    ' Existing and appended names use the same punctuation and accent rules.
    idx = srch_index("fx2")
    srch_addGroup("fx2", "movie", 1, [{ id: "extra", name: "Léon: The Professional!" }])
    eq(t, "appended name normalized", idx.names.Peek(), " leon the professional ")
    srch_forget("fx2")
    eq(t, "reloaded name normalized", srch_index("fx2").names.Peek(), " leon the professional ")

    ' --- keepRecent cap ---
    list = []
    for each added in [5, 9, 1, 7, 9]
        srch_keepRecent(list, { id: "a" + added.ToStr(), added: added }, 0, 3)
    end for
    eqJson(t, "keepRecent cap", idsOf(list), ["a9", "a9", "a7"])

    ' --- scores ---
    q = srch_query("BBC One")
    eq(t, "query words", q.words.Count(), 2)
    eq(t, "query probe is longest", q.probe, "bbc")
    eq(t, "score exact", srch_score(" bbc one ", q), 100)
    eq(t, "score starts + whole", srch_score(" bbc one hd ", q), 85)
    eq(t, "score phrase + whole", srch_score(" uk bbc one ", q), 65)
    eq(t, "score whole words", srch_score(" one bbc ", q), 50)
    eq(t, "score starts", srch_score(" bbc ones ", q), 75)
    eq(t, "score prefix", srch_score(" ones bbcx ", q), 40)
    eq(t, "score substring", srch_score(" cbbc one ", q), 1)
    eq(t, "score none", srch_score(" bbc two ", q), 0)
    isInvalid(t, "query without words", srch_query(" - "))
    ok(t, "rank key orders by score", srch_rankKey(85, 12, 0) < srch_rankKey(65, 5, 0))
    ok(t, "rank key orders by length", srch_rankKey(85, 9, 50) < srch_rankKey(85, 12, 1))
    ok(t, "rank key orders by catalog", srch_rankKey(85, 12, 3) < srch_rankKey(85, 12, 40))

    ' --- search ---
    sources = [fx, fx2]
    eqJson(t, "bbc one ranking", namesOf(search("bbc one", sources, 10)), ["BBC One", "BBC One HD", "BBC One London"])
    eqJson(t, "bbc word prefix beats substring", namesOf(search("bbc", sources, 10)), ["BBC One", "BBC Two", "BBC One HD", "BBC One London", "UK | BBC News"])
    eqJson(t, "whole word before longer prefix", namesOf(search("espn", sources, 10)), ["ESPN HD", "ESPN2"])
    eqJson(t, "substring fallback", namesOf(search("atrix", sources, 10)), ["The Matrix", "Matrix Reloaded"])
    eqJson(t, "accents folded in names", namesOf(search("amelie", sources, 10)), ["Amélie"])
    eqJson(t, "accents folded in query", namesOf(search("Séries", sources, 10)), ["TF1 Séries Films"])
    eqJson(t, "punctuation in names", namesOf(search("leon professional", sources, 10)), ["Léon: The Professional"])
    eqJson(t, "words in any order", namesOf(search("event sky", sources, 10)), ["Sky Sports Main Event"])
    eqJson(t, "the: start before middle", namesOf(search("the", sources, 10)), ["The Matrix", "Léon: The Professional", "The Office (US)"])
    eqJson(t, "separator rows never match", namesOf(search("uk news", sources, 10)), ["UK | BBC News"])
    eqJson(t, "limit per kind", namesOf(search("toy", sources, 2)), ["Toy Story", "Toy Story 2"])
    eqJson(t, "across sources", namesOf(search("toy story 4", sources, 5)), ["Toy Story 4"])
    eq(t, "nothing found", search("zzz", sources, 10).Count(), 0)
    eq(t, "empty query", search("  ", sources, 10).Count(), 0)
    eq(t, "zero limit", search("bbc", sources, 0).Count(), 0)
    eq(t, "unsynced source skipped", search("bbc", [{ id: "nope" }], 10).Count(), 0)

    hits = search("matrix reloaded", sources, 10)
    eq(t, "result ref", hits[0].ref, "fx|movie|m2")
    eq(t, "result kind", hits[0].kind, "movie")
    eq(t, "result source", hits[0].sourceId, "fx")
    eq(t, "result group index", hits[0].groupIndex, 0)
    eq(t, "result group name", hits[0].group, "Action")
    eq(t, "result item", hits[0].item.year, "2003")
    hits = search("bbc two", sources, 10)
    eq(t, "ids are case-sensitive", hits[0].ref, "fx2|live|X1")
    hits = search("breaking", sources, 10)
    eq(t, "series result", hits[0].ref, "fx|series|s1")
    eq(t, "series item poster", hits[0].item.poster, "http://img/s1.jpg")

    ' kinds come in order live, movie, series
    hits = search("s", sources, 50)
    lastKind = 0
    ordered = true
    for each h in hits
        k = 0
        if h.kind = "movie" then k = 1
        if h.kind = "series" then k = 2
        if k < lastKind then ordered = false
        lastKind = k
    end for
    ok(t, "kinds ordered", ordered)

    ' A re-sync rewrites the index; the worker's cached copy follows.
    fixture.fx.movie[1].items.Push({ id: "m7", name: "Toy Soldiers", added: 900 })
    writeCatalog("fx", fixture.fx)
    srch_writeIndex(fx)
    eqJson(t, "re-indexed", namesOf(search("toy s", [fx], 10)), ["Toy Story", "Toy Story 2", "Toy Soldiers"])
    recent = ParseJson(cache_readText("fx", "recent.json"))
    eq(t, "re-indexed recent", recent.movie[0].item.id, "m7")

    ' Search through the worker op shape.
    res = srch_search("espn", sources, 1)
    eq(t, "search ok", res.ok, true)
    eq(t, "search limit 1", res.data.Count(), 1)

    ' The open-group cache is bounded by items as well as groups; the newest group always stays.
    groups = [{ size: 15000 }, { size: 4000 }, { size: 3000 }, { size: 10 }]
    srch_trimGroups(groups, 24, 20000)
    eq(t, "group cache bounded by items", groups.Count(), 2)
    one = [{ size: 50000 }]
    srch_trimGroups(one, 24, 20000)
    eq(t, "newest group kept", one.Count(), 1)
    finish(t)
end sub

function search(query as string, sources as object, limit as integer) as object
    return srch_search(query, sources, limit).data
end function

function namesOf(hits as object) as object
    out = []
    for each h in hits
        out.Push(h.name)
    end for
    return out
end function

function idsOf(list as object) as object
    out = []
    for each e in list
        if e.item <> invalid then
            out.Push(e.item.id)
        else
            out.Push(e.id)
        end if
    end for
    return out
end function

' Writes a fixture catalog ({ live, movie, series: [{ group, items }] }) through Cache.brs.
sub writeCatalog(sourceId as string, data as object)
    w = cache_beginSync(sourceId)
    counts = { live: 0, movie: 0, series: 0 }
    for each kind in ["live", "movie", "series"]
        parts = data[kind]
        groups = []
        for each part in parts
            groups.Push(mdl_group(part.group.id, part.group.name, part.items.Count(), kind))
        end for
        cache_putGroups(w, kind, groups)
        for i = 0 to parts.Count() - 1
            cache_putItems(w, kind, i, parts[i].items)
            counts[kind] = counts[kind] + parts[i].items.Count()
        end for
    end for
    cache_commit(w, counts)
end sub
