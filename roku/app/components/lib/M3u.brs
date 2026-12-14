' M3u.brs (prefix m3u_, owner: m3u): Chunked M3U parser and VOD/series detection, ported from crates/iptv-core (M3U). Downloads the playlist to a file with http_download and parses it in chunks so a 100k-line list never sits in one string; url-tvg / x-tvg-url go to source.epgUrl when it is empty.
'
' STUB from the foundation commit: the signatures below are final; the bodies answer
' "unsupported" until the m3u work lands. CatalogTask dispatches here when source.type is
' "m3u".
'
' Every function returns { ok: true, data } or { ok: false, error: { code, message } } with the
' codes of design.md (network, auth, expired, notFound, format, unsupported, parse, storage, limit).
' Provider traffic only through Http.brs (http_get, http_getJson, http_download), only from the
' Catalog worker. Never print URLs, user names, passwords, tokens or MACs.
'
'   m3u_sync(source, progress) -> data { counts: { live, movie, series } }
'       Fetches the whole catalog and writes it ONLY through Cache.brs:
'         w = cache_beginSync(source.id); cache_putGroups(w, kind, [Group]);
'         cache_putItems(w, kind, groupIndex, [item]); cache_commit(w, counts)
'       Items are normalised with mdl_channel / mdl_movie / mdl_series. Report progress with
'       progress.report(stage, done, total), stage "connect" | "live" | "movie" | "series";
'       call it at least every few hundred items: CatalogTask answers cached reads from other
'       screens inside that call, so a long sync never freezes browsing.
'   m3u_movieInfo(source, id) -> data MovieInfo { plot, cast, director, genre, backdrop, duration, rating, year }
'   m3u_seriesInfo(source, id) -> data SeriesInfo { plot, cast, genre, backdrop, year, rating,
'       seasons: [{ num, name, episodes: [Episode via mdl_episode] }] }
'       (CatalogTask caches info results with cache_writeInfo; don't cache them here.)
'   m3u_streamUrl(source, args) -> data { url, format, headers }
'       args { kind: "live" | "movie" | "episode", item, start?, duration? }; start (unix s) and
'       duration (s) mean catch-up. format from u_streamFormat(url) unless the provider knows
'       better; headers { userAgent?, referrer?, origin? } (u_mergeHeaders) or {}.
'   m3u_account(source) -> data { status, expires (unix s, 0 = never), maxConnections,
'       activeConnections } or {} when the provider has no account info.
'   m3u_shortEpg(source, channel) -> data [Programme { start, stop, title, desc }] (provider
'       now/next; [] when it has none).

function m3u_sync(source as object, progress as object) as object
    return m3u_notYet()
end function

function m3u_movieInfo(source as object, id as string) as object
    return m3u_notYet()
end function

function m3u_seriesInfo(source as object, id as string) as object
    return m3u_notYet()
end function

function m3u_streamUrl(source as object, args as object) as object
    return m3u_notYet()
end function

function m3u_account(source as object) as object
    return m3u_notYet()
end function

function m3u_shortEpg(source as object, channel as object) as object
    return { ok: true, data: [] }
end function

function m3u_notYet() as object
    return { ok: false, error: { code: "unsupported", message: "M3U support is not built yet" } }
end function
