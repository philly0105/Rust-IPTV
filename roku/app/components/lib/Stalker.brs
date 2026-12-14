' Stalker.brs (prefix stk_, owner: providers): Stalker/Ministra portal client (handshake, get_profile, itv/vod/series lists, create_link), ported from crates/iptv-core (Stalker). The MAC goes in the cookie and is never logged.
'
' STUB from the foundation commit: the signatures below are final; the bodies answer
' "unsupported" until the providers work lands. CatalogTask dispatches here when source.type is
' "stalker".
'
' Every function returns { ok: true, data } or { ok: false, error: { code, message } } with the
' codes of design.md (network, auth, expired, notFound, format, unsupported, parse, storage, limit).
' Provider traffic only through Http.brs (http_get, http_getJson, http_download), only from the
' Catalog worker. Never print URLs, user names, passwords, tokens or MACs.
'
'   stk_sync(source, progress) -> data { counts: { live, movie, series } }
'       Fetches the whole catalog and writes it ONLY through Cache.brs:
'         w = cache_beginSync(source.id); cache_putGroups(w, kind, [Group]);
'         cache_putItems(w, kind, groupIndex, [item]); cache_commit(w, counts)
'       Items are normalised with mdl_channel / mdl_movie / mdl_series. Report progress with
'       progress.report(stage, done, total), stage "connect" | "live" | "movie" | "series";
'       call it at least every few hundred items: CatalogTask answers cached reads from other
'       screens inside that call, so a long sync never freezes browsing.
'   stk_movieInfo(source, id) -> data MovieInfo { plot, cast, director, genre, backdrop, duration, rating, year }
'   stk_seriesInfo(source, id) -> data SeriesInfo { plot, cast, genre, backdrop, year, rating,
'       seasons: [{ num, name, episodes: [Episode via mdl_episode] }] }
'       (CatalogTask caches info results with cache_writeInfo; don't cache them here.)
'   stk_streamUrl(source, args) -> data { url, format, headers }
'       args { kind: "live" | "movie" | "episode", item, start?, duration? }; start (unix s) and
'       duration (s) mean catch-up. format from u_streamFormat(url) unless the provider knows
'       better; headers { userAgent?, referrer?, origin? } (u_mergeHeaders) or {}.
'   stk_account(source) -> data { status, expires (unix s, 0 = never), maxConnections,
'       activeConnections } or {} when the provider has no account info.
'   stk_shortEpg(source, channel) -> data [Programme { start, stop, title, desc }] (provider
'       now/next; [] when it has none).

function stk_sync(source as object, progress as object) as object
    return stk_notYet()
end function

function stk_movieInfo(source as object, id as string) as object
    return stk_notYet()
end function

function stk_seriesInfo(source as object, id as string) as object
    return stk_notYet()
end function

function stk_streamUrl(source as object, args as object) as object
    return stk_notYet()
end function

function stk_account(source as object) as object
    return stk_notYet()
end function

function stk_shortEpg(source as object, channel as object) as object
    return { ok: true, data: [] }
end function

function stk_notYet() as object
    return { ok: false, error: { code: "unsupported", message: "Stalker support is not built yet" } }
end function
