' Search.brs (prefix srch_, owner: home): the search index and matching (design.md, Catalog worker
' op "search"). CatalogTask calls srch_writeIndex after every successful sync and srch_search for
' the "search" op; both run on the worker thread. Needs Util.brs, Model.brs, Cache.brs.
'
'   srch_writeIndex(source) -> { ok, data: { lines } }
'       builds search.txt for the source from its cached catalog (cache_groups/cache_items):
'       one line per item "kind \t id \t groupIndex \t name". Provider heading rows
'       ("##### SPORTS #####") are left out, as the desktop drops them from results. It also
'       writes recent.json, the newest movies and series by `added`, for Home's Recently added
'       rails: { movie: [{ groupIndex, item }], series: [...] }, newest first.
'   srch_search(query, sources, limit) -> { ok, data: [{ ref, kind, name, sourceId, groupIndex,
'       group, item }] } across the given sources ([Source]), best matches first, at most `limit`
'       of each kind, so one kind never crowds out the others (the desktop's catalog.search caps
'       each type the same way). `group` is the item's group name, for parental checks.
'       `keep` (optional) is a function(ref, groupName) -> boolean; results it refuses (parental
'       Hide) are skipped before the per-kind limit, so a page never comes back short.
'   srch_itemsByRef(sourceId, kind, ids) -> { ok, data: [{ ref, kind, sourceId, groupIndex, group,
'       item }] }: the cached items with those ids, found through search.txt (a ref without a
'       group hint), in the order of `ids`; ids the cache doesn't hold are left out.
'   srch_normalize(text) -> string   lowercased, Latin accents folded, punctuation turned into
'       single spaces, trimmed: the form both the index and the query are matched in
'
' Matching ports the core's search (crates/iptv-core/src/catalog/mod.rs, search_groups): every
' query word must start a word of the name (word-prefix match); when no item of any kind matches
' that way, names that merely contain every word are returned instead (the core's substring
' fallback). The core ranks with bm25, which needs a full-text index; here the ranking is tiers:
' the exact name, then names that start with the query, then names holding the query as a phrase,
' then names holding every word whole (rankChannels in src/features/vod/lib/search.ts), then other
' word-prefix matches. Ties go to the shorter name, then to catalog order.
'
' The worker keeps each source's parsed index in memory (m.srchIdx, keyed by the catalog's sync
' time) and the last few group files it opened (m.srchGroups), so typing a longer query doesn't
' re-read the cache.

' ---- index ---------------------------------------------------------------------------------------

function srch_writeIndex(source as object) as object
    sid = u_text(source.id)
    lines = []
    recent = { movie: [], series: [] }
    keep = srch_recentMax()
    for each kind in mdl_kinds()
        groups = cache_groups(sid, kind)
        if groups <> invalid then
            for gi = 0 to groups.Count() - 1
                items = cache_items(sid, kind, gi)
                if items <> invalid then
                    for each item in items
                        if type(item) = "roAssociativeArray" then
                            line = srch_indexLine(kind, item, gi)
                            if line <> "" then lines.Push(line)
                            if kind <> "live" then srch_keepRecent(recent[kind], item, gi, keep)
                        end if
                    end for
                end if
            end for
        end if
    end for
    srch_forget(sid)
    if not cache_writeText(sid, "search.txt", lines.Join(Chr(10))) then return { ok: false, error: { code: "storage", message: "search index write failed" } }
    cache_writeText(sid, "recent.json", FormatJson(recent))
    return { ok: true, data: { lines: lines.Count() } }
end function

' Adds one group fetched on demand (Xtream) to the index: its lines are appended to search.txt
' (and to the parsed index the worker holds), and movies and series update recent.json.
sub srch_addGroup(sourceId as string, kind as string, groupIndex as integer, items as object)
    lines = []
    for each item in items
        if type(item) = "roAssociativeArray" then
            line = srch_indexLine(kind, item, groupIndex)
            if line <> "" then lines.Push(line)
        end if
    end for
    if lines.Count() > 0 then
        ' Each append starts with a line break; an empty line (at the start of an empty file) is
        ' skipped when the index is read.
        text = Chr(10) + lines.Join(Chr(10))
        path = cache_dir(sourceId) + "/search.txt"
        if u_fileExists(path) then
            ba = CreateObject("roByteArray")
            ba.FromAsciiString(text)
            if not ba.AppendFile(path) then print "Search: index append failed"
        else
            cache_writeText(sourceId, "search.txt", text)
        end if
        idx = invalid
        if m.srchIdx <> invalid then idx = m.srchIdx.Lookup(sourceId)
        if type(idx) = "roAssociativeArray" then
            folded = srch_foldLetters(lines.Join(Chr(10))).Split(Chr(10))
            for i = 0 to lines.Count() - 1
                idx.lines.Push(lines[i])
                idx.names.Push(srch_nameColumn(folded[i], Chr(9)))
            end for
            idx.byKey = invalid
        end if
    end if
    if kind <> "live" then
        recent = invalid
        recentText = cache_readText(sourceId, "recent.json")
        if recentText <> "" then recent = ParseJson(recentText)
        if type(recent) <> "roAssociativeArray" then recent = { movie: [], series: [] }
        if type(recent[kind]) <> "roArray" then recent[kind] = []
        keep = srch_recentMax()
        for each item in items
            if type(item) = "roAssociativeArray" then srch_keepRecent(recent[kind], item, groupIndex, keep)
        end for
        cache_writeText(sourceId, "recent.json", FormatJson(recent))
    end if
end sub

' After a re-sync of on-demand groups: rewrites the old search.txt and recent.json texts with the
' groups' new indexes. moved: { kind: { "old index": new index } or invalid (kind unchanged) };
' lines of groups that are gone are dropped.
sub srch_remapIndex(sourceId as string, oldSearch as string, oldRecent as string, moved as object)
    out = []
    if oldSearch <> "" then
        for each line in oldSearch.Split(Chr(10))
            p = srch_parseLine(line)
            if p <> invalid then
                map = moved.Lookup(p.kind)
                if map = invalid then
                    out.Push(line)
                else
                    gi = map.Lookup(p.groupIndex.ToStr())
                    if gi <> invalid then out.Push(p.kind + Chr(9) + p.id + Chr(9) + gi.ToStr() + Chr(9) + p.name)
                end if
            end if
        end for
    end if
    srch_forget(sourceId)
    ' The commit removed search.txt; a missing file reads as an empty index.
    if out.Count() > 0 then cache_writeText(sourceId, "search.txt", out.Join(Chr(10)))
    if oldRecent = "" then return
    recent = ParseJson(oldRecent)
    if type(recent) <> "roAssociativeArray" then return
    for each kind in ["movie", "series"]
        kept = []
        map = moved.Lookup(kind)
        for each e in u_arr(recent[kind])
            if map = invalid then
                kept.Push(e)
            else
                gi = map.Lookup(u_num(u_aa(e).groupIndex).ToStr())
                if gi <> invalid then
                    e.groupIndex = gi
                    kept.Push(e)
                end if
            end if
        end for
        recent[kind] = kept
    end for
    cache_writeText(sourceId, "recent.json", FormatJson(recent))
end sub

' How many of the newest movies and series recent.json keeps.
function srch_recentMax() as integer
    return 40
end function

' One search.txt line for an item, or "" for an item that can't be indexed (no id, an id that would
' break the line, a heading row).
function srch_indexLine(kind as string, item as object, groupIndex as integer) as string
    id = u_text(item.id)
    if id = "" or Instr(1, id, Chr(9)) > 0 or Instr(1, id, Chr(10)) > 0 or Instr(1, id, Chr(13)) > 0 then return ""
    name = u_text(item.name)
    if srch_isSeparator(name) then return ""
    name = name.Replace(Chr(9), " ").Replace(Chr(13), " ").Replace(Chr(10), " ").Trim()
    if name = "" then return ""
    return kind + Chr(9) + id + Chr(9) + groupIndex.ToStr() + Chr(9) + name
end function

' A provider's heading row, not a channel: a run of 3+ # = * ~ _ at either end
' (isSeparatorName in src/lib/channelName.ts).
function srch_isSeparator(name as string) as boolean
    if m.srchSepRe = invalid then m.srchSepRe = CreateObject("roRegex", "^\s*[#=*~_]{3,}|[#=*~_]{3,}\s*$", "")
    return m.srchSepRe.IsMatch(name)
end function

' Inserts { groupIndex, item } into `list` (newest `added` first), keeping at most `keep`. Items
' without an added time are left out.
sub srch_keepRecent(list as object, item as object, groupIndex as integer, keep as integer)
    added = u_num(item.added)
    if added <= 0 then return
    n = list.Count()
    if n >= keep and added <= u_num(list[n - 1].item.added) then return
    at = n
    for i = 0 to n - 1
        if added > u_num(list[i].item.added) then
            at = i
            exit for
        end if
    end for
    entry = { groupIndex: groupIndex, item: item }
    if at = n then
        list.Push(entry)
    else
        list.Push(list[n - 1])
        for j = n - 1 to at + 1 step -1
            list[j] = list[j - 1]
        end for
        list[at] = entry
    end if
    while list.Count() > keep
        list.Pop()
    end while
end sub

' Drops what the worker keeps in memory for a source (after its index is rewritten).
sub srch_forget(sourceId as string)
    if m.srchIdx <> invalid then m.srchIdx.Delete(sourceId)
    if m.srchGroups <> invalid then
        kept = []
        for each entry in m.srchGroups
            if entry.sourceId <> sourceId then kept.Push(entry)
        end for
        m.srchGroups = kept
    end if
end sub

' A source's parsed index: { stamp, lines: [raw line], names: [" normalized name "] }, or invalid
' when the source has no catalog. Rebuilt when the catalog's sync time changes.
function srch_index(sourceId as string) as dynamic
    meta = cache_meta(sourceId)
    if meta = invalid then return invalid
    stamp = u_text(meta.syncedAt)
    if m.srchIdx = invalid then
        m.srchIdx = {}
        m.srchIdx.SetModeCaseSensitive()
    end if
    cached = m.srchIdx.Lookup(sourceId)
    if type(cached) = "roAssociativeArray" and cached.stamp = stamp then return cached
    text = cache_readText(sourceId, "search.txt")
    idx = { stamp: stamp, lines: [], names: [] }
    if text <> "" then
        idx.lines = text.Split(Chr(10))
        ' Fold letters in bulk. Roku's regex ReplaceAll stalls on a large
        ' catalog, so srch_nameColumn handles punctuation one title at a time.
        folded = srch_foldLetters(text).Split(Chr(10))
        sep = Chr(9)
        names = []
        for i = 0 to idx.lines.Count() - 1
            names.Push(srch_nameColumn(folded[i], sep))
        end for
        idx.names = names
    end if
    m.srchIdx[sourceId] = idx
    return idx
end function

' " name " (space-padded, for word-boundary tests) from a folded index line: what follows the
' third tab.
function srch_nameColumn(line as dynamic, sep as string) as string
    if line = invalid then return " "
    a = Instr(1, line, sep)
    if a = 0 then return " "
    b = Instr(a + 1, line, sep)
    if b = 0 then return " "
    c = Instr(b + 1, line, sep)
    if c = 0 then return " "
    return " " + m.srchPunctRe.ReplaceAll(Mid(line, c + 1), " ").Trim() + " "
end function

' ---- text ----------------------------------------------------------------------------------------

function srch_normalize(text as string) as string
    s = srch_fold(text)
    s = s.Replace(Chr(9), " ").Replace(Chr(10), " ")
    if m.srchSpaceRe = invalid then m.srchSpaceRe = CreateObject("roRegex", " {2,}", "")
    return m.srchSpaceRe.ReplaceAll(s, " ").Trim()
end function

' Lowercase, Latin accents folded (the letters mdl_foldTable folds), a few common Unicode
' punctuation marks and every ASCII character but letters, digits, tab and line break turned into
' one space per run. Preserves tabs and line breaks.
function srch_fold(text as string) as string
    s = srch_foldLetters(text)
    return m.srchPunctRe.ReplaceAll(s, " ")
end function

function srch_foldLetters(text as string) as string
    s = LCase(text)
    if m.srchWideRe = invalid then
        m.srchWideRe = CreateObject("roRegex", "[^\x00-\x7f]", "")
        m.srchPunctRe = CreateObject("roRegex", "[\x00-\x08\x0b-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+", "")
    end if
    if m.srchWideRe.IsMatch(s) then
        for each pair in srch_foldPairs()
            chars = pair[0]
            for i = 1 to Len(chars)
                c = Mid(chars, i, 1)
                if Instr(1, s, c) > 0 then s = s.Replace(c, pair[1])
            end for
        end for
    end if
    return s
end function

' [characters, replacement] pairs: Model.brs's accent folding (both cases, because LCase may leave
' non-ASCII capitals alone on a device), plus punctuation outside ASCII that names often hold.
function srch_foldPairs() as object
    if m.srchPairs <> invalid then return m.srchPairs
    m.srchPairs = [
        ["àáâãäåāăąÀÁÂÃÄÅĀĂĄ", "a"], ["çćčÇĆČ", "c"], ["ďđĎĐ", "d"], ["èéêëēėęěÈÉÊËĒĖĘĚ", "e"],
        ["ğĞ", "g"], ["ìíîïīıįÌÍÎÏĪİĮ", "i"], ["łľŁĽ", "l"], ["ñńňÑŃŇ", "n"],
        ["òóôõöøōőÒÓÔÕÖØŌŐ", "o"], ["řŘ", "r"], ["śšşșŚŠŞȘ", "s"], ["ťţțŤŢȚ", "t"],
        ["ùúûüūůűųÙÚÛÜŪŮŰŲ", "u"], ["ýÿÝŸ", "y"], ["źżžŹŻŽ", "z"], ["ßẞ", "ss"], ["æÆ", "ae"],
        ["œŒ", "oe"], ["‘’‚‛“”„«»‹›–—―•·…★☆♦♥™®©°", " "]
    ]
    return m.srchPairs
end function

' The query's words: { phrase (the normalized query), words: [{ w, sw: " w", ww: " w " }], probe
' (the longest word, tested first) }, or invalid when the query has no word. At most 16 words, as
' the core's fts_words.
function srch_query(query as string) as dynamic
    phrase = srch_normalize(query)
    if phrase = "" then return invalid
    words = []
    probe = ""
    for each w in phrase.Split(" ")
        if w <> "" and words.Count() < 16 then
            words.Push({ w: w, sw: " " + w, ww: " " + w + " " })
            if Len(w) > Len(probe) then probe = w
        end if
    end for
    if words.Count() = 0 then return invalid
    return { phrase: phrase, spaced: " " + phrase, whole: " " + phrase + " ", words: words, probe: probe }
end function

' ---- matching ------------------------------------------------------------------------------------

' How well a name matches, 0 for no match. `name` is " normalized name " (srch_nameColumn); `q`
' is srch_query's result.
'   100  the name is the query
'    85  the name starts with the query and holds every word whole ("bbc one" for "BBC One HD")
'    75  the name starts with the query
'    65  the name holds the query as a phrase and every word whole
'    55  the name holds the query as a phrase at a word start
'    50  every word is a whole word of the name
'    40  every word starts a word of the name
'     1  every word is somewhere in the name (only used when nothing scores 40 or more)
function srch_score(name as string, q as object) as integer
    if Instr(1, name, q.probe) = 0 then return 0
    prefixAll = true
    wholeAll = true
    for each w in q.words
        if Instr(1, name, w.w) = 0 then return 0
        if Instr(1, name, w.sw) = 0 then
            prefixAll = false
        else if wholeAll and Instr(1, name, w.ww) = 0 then
            wholeAll = false
        end if
    end for
    if not prefixAll then return 1
    if name = q.whole then return 100
    score = 40
    if wholeAll then score = 50
    if Left(name, Len(q.spaced)) = q.spaced then return score + 35
    if Instr(1, name, q.spaced) > 0 then return score + 15
    return score
end function

' The ranking key of a match: higher scores first, then shorter names, then catalog order.
function srch_rankKey(score as integer, nameLen as integer, order as integer) as string
    if nameLen > 9999 then nameLen = 9999
    return Right("00" + (100 - score).ToStr(), 3) + Right("000" + nameLen.ToStr(), 4) + Right("000000" + order.ToStr(), 7)
end function

function srch_search(query as string, sources as object, limit as integer, keep = invalid as dynamic) as object
    out = []
    q = srch_query(query)
    if q = invalid or limit <= 0 then return { ok: true, data: out }
    found = { live: [], movie: [], series: [] }
    loose = { live: [], movie: [], series: [] }
    anyStrong = false
    order = 0
    sep = Chr(9)
    indexes = []
    for si = 0 to sources.Count() - 1
        sid = u_text(u_aa(sources[si]).id)
        idx = invalid
        if sid <> "" then idx = srch_index(sid)
        indexes.Push({ sid: sid, idx: idx })
        if idx <> invalid then
            names = idx.names
            for i = 0 to names.Count() - 1
                name = names[i]
                if Instr(1, name, q.probe) > 0 then
                    score = srch_score(name, q)
                    if score > 0 then
                        line = idx.lines[i]
                        kind = Left(line, Instr(1, line, sep) - 1)
                        target = invalid
                        if score > 1 then
                            target = found.Lookup(kind)
                            anyStrong = true
                        else if not anyStrong then
                            target = loose.Lookup(kind)
                        end if
                        if type(target) = "roArray" then target.Push({ k: srch_rankKey(score, Len(name), order + i), s: si, i: i })
                    end if
                end if
            end for
            order = order + names.Count()
        end if
    end for
    if not anyStrong then found = loose
    for each kind in mdl_kinds()
        list = found[kind]
        list.SortBy("k")
        taken = 0
        ' An item listed in two groups (groups fetched one by one) is one result.
        seen = {}
        seen.SetModeCaseSensitive()
        for each hit in list
            if taken >= limit then exit for
            res = srch_result(indexes[hit.s].sid, indexes[hit.s].idx, hit.i)
            if res <> invalid and seen.DoesExist(res.ref) then res = invalid
            if res <> invalid and keep <> invalid then
                if not keep(res.ref, res.group) then res = invalid
            end if
            if res <> invalid then
                seen[res.ref] = true
                out.Push(res)
                taken = taken + 1
            end if
        end for
    end for
    return { ok: true, data: out }
end function

function srch_itemsByRef(sourceId as string, kind as string, ids as object) as object
    out = []
    idx = srch_index(sourceId)
    if idx = invalid or ids.Count() = 0 then return { ok: true, data: out }
    if idx.byKey = invalid then
        ' kind 	 id -> line index, built the first time a source is asked (kept with the index).
        byKey = {}
        byKey.SetModeCaseSensitive()
        sep = Chr(9)
        for i = 0 to idx.lines.Count() - 1
            line = idx.lines[i]
            a = Instr(1, line, sep)
            if a > 0 then
                b = Instr(a + 1, line, sep)
                if b > 0 then byKey[Left(line, b - 1)] = i
            end if
        end for
        idx.byKey = byKey
    end if
    for each id in ids
        i = idx.byKey.Lookup(kind + Chr(9) + u_text(id))
        if type(i) = "roInt" or type(i) = "Integer" or type(i) = "roInteger" then
            res = srch_result(sourceId, idx, i)
            if res <> invalid then out.Push(res)
        end if
    end for
    return { ok: true, data: out }
end function

' One search result from an index line, with its item from the group file, or invalid when the
' cache no longer holds the item.
function srch_result(sid as string, idx as dynamic, lineIndex as integer) as dynamic
    if idx = invalid then return invalid
    p = srch_parseLine(idx.lines[lineIndex])
    if p = invalid then return invalid
    group = srch_group(sid, idx.stamp, p.kind, p.groupIndex)
    if group = invalid then return invalid
    item = group.byId.Lookup(p.id)
    if type(item) <> "roAssociativeArray" then return invalid
    return { ref: mdl_ref(sid, p.kind, p.id), kind: p.kind, name: p.name, sourceId: sid, groupIndex: p.groupIndex, group: group.name, item: item }
end function

' { kind, id, groupIndex, name } from a raw search.txt line, or invalid.
function srch_parseLine(line as dynamic) as dynamic
    if not u_isString(line) then return invalid
    sep = Chr(9)
    a = Instr(1, line, sep)
    if a <= 1 then return invalid
    b = Instr(a + 1, line, sep)
    if b = 0 then return invalid
    c = Instr(b + 1, line, sep)
    if c = 0 then return invalid
    return { kind: Left(line, a - 1), id: Mid(line, a + 1, b - a - 1), groupIndex: u_num(Mid(line, b + 1, c - b - 1)), name: Mid(line, c + 1) }
end function

' A group's items by id plus its name, from the last few group files opened ({ sourceId, key,
' stamp, name, byId }), or invalid when the group isn't cached.
function srch_group(sourceId as string, stamp as string, kind as string, groupIndex as integer) as dynamic
    key = sourceId + "|" + kind + "|" + groupIndex.ToStr()
    if m.srchGroups = invalid then m.srchGroups = []
    for i = 0 to m.srchGroups.Count() - 1
        entry = m.srchGroups[i]
        if entry.key = key and entry.stamp = stamp then
            if i > 0 then
                m.srchGroups.Delete(i)
                m.srchGroups.Unshift(entry)
            end if
            return entry
        end if
    end for
    items = cache_items(sourceId, kind, groupIndex)
    if items = invalid then return invalid
    byId = {}
    byId.SetModeCaseSensitive()
    for each item in items
        if type(item) = "roAssociativeArray" then byId[u_text(item.id)] = item
    end for
    name = ""
    groups = cache_groups(sourceId, kind)
    if groups <> invalid and groupIndex >= 0 and groupIndex < groups.Count() then name = u_text(groups[groupIndex].name)
    entry = { sourceId: sourceId, key: key, stamp: stamp, name: name, byId: byId, size: items.Count() }
    m.srchGroups.Unshift(entry)
    srch_trimGroups(m.srchGroups, 24, srch_groupItemBudget())
    return entry
end function

' Items the open-group cache may hold in all: one huge M3U group counts for what it holds.
function srch_groupItemBudget() as integer
    return 20000
end function

' Drops the least recently used groups past `maxGroups` or `maxItems` items; the newest stays.
sub srch_trimGroups(list as object, maxGroups as integer, maxItems as integer)
    total = 0
    for each entry in list
        total = total + u_num(entry.size)
    end for
    while list.Count() > 1 and (list.Count() > maxGroups or total > maxItems)
        total = total - u_num(list.Pop().size)
    end while
end sub
