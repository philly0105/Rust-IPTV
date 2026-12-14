' Xtream.brs (prefix xt_, owner: providers): Xtream Codes API client (player_api.php) and normalisation, ported from crates/iptv-core (Xtream). Live via get_live_categories/get_live_streams, VOD via get_vod_categories/get_vod_streams/get_vod_info, series via get_series_categories/get_series/get_series_info, account via player_api.php user_info, short EPG via get_short_epg. Live and catch-up stream URLs ask for .m3u8 (design.md, Playback).
'
' STUB from the foundation commit: the signatures below are final; the bodies answer
' "unsupported" until the providers work lands. CatalogTask dispatches here when source.type is
' "xtream".
'
' Every function returns { ok: true, data } or { ok: false, error: { code, message } } with the
' codes of design.md (network, auth, expired, notFound, format, unsupported, parse, storage, limit).
' Provider traffic only through Http.brs (http_get, http_getJson, http_download), only from the
' Catalog worker. Never print URLs, user names, passwords, tokens or MACs.
'
'   xt_sync(source, progress) -> data { counts: { live, movie, series } }
'       Fetches the whole catalog and writes it ONLY through Cache.brs:
'         w = cache_beginSync(source.id); cache_putGroups(w, kind, [Group]);
'         cache_putItems(w, kind, groupIndex, [item]); cache_commit(w, counts)
'       Items are normalised with mdl_channel / mdl_movie / mdl_series. Report progress with
'       progress.report(stage, done, total), stage "connect" | "live" | "movie" | "series";
'       call it at least every few hundred items: CatalogTask answers cached reads from other
'       screens inside that call, so a long sync never freezes browsing.
'   xt_movieInfo(source, id) -> data MovieInfo { plot, cast, director, genre, backdrop, duration, rating, year }
'   xt_seriesInfo(source, id) -> data SeriesInfo { plot, cast, genre, backdrop, year, rating,
'       seasons: [{ num, name, episodes: [Episode via mdl_episode] }] }
'       (CatalogTask caches info results with cache_writeInfo; don't cache them here.)
'   xt_streamUrl(source, args) -> data { url, format, headers }
'       args { kind: "live" | "movie" | "episode", item, start?, duration? }; start (unix s) and
'       duration (s) mean catch-up. format from u_streamFormat(url) unless the provider knows
'       better; headers { userAgent?, referrer?, origin? } (u_mergeHeaders) or {}.
'   xt_account(source) -> data { status, expires (unix s, 0 = never), maxConnections,
'       activeConnections } or {} when the provider has no account info.
'   xt_shortEpg(source, channel) -> data [Programme { start, stop, title, desc }] (provider
'       now/next; [] when it has none).

function xt_sync(source as object, progress as object) as object
    return xt_notYet()
end function

function xt_movieInfo(source as object, id as string) as object
    return xt_notYet()
end function

function xt_seriesInfo(source as object, id as string) as object
    return xt_notYet()
end function

function xt_streamUrl(source as object, args as object) as object
    return xt_notYet()
end function

function xt_account(source as object) as object
    return xt_notYet()
end function

function xt_shortEpg(source as object, channel as object) as object
    return { ok: true, data: [] }
end function

function xt_notYet() as object
    return { ok: false, error: { code: "unsupported", message: "Xtream support is not built yet" } }
end function
