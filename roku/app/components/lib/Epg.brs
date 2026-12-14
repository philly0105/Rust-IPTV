' Epg.brs (prefix epg_, owner: epg): guide data and guide maths (design.md, Guide). EpgTask calls
' the three op functions; screens call the pure helpers. epg_send / epg_cancel belong to
' EpgClient.brs: don't define them here.
'
' STUB from the foundation commit: the signatures below are final; the bodies return empty
' guide data until the epg work lands.
'
' Op functions (EpgTask, worker thread; guide downloads only through Http.brs, only from EpgTask):
'   epg_range(source, channels, fromSec, toSec) -> { ok, data: { channelId: [Programme] } }
'       channels: [Channel]; keyed by Channel.id; programmes overlapping fromSec..toSec, sorted
'   epg_nowNext(source, channels, nowSec) -> { ok, data: { channelId: { now: Programme | invalid,
'       next: Programme | invalid } } }
'   epg_ingest(source, force, progress) -> { ok, data: { channels, programmes } }
'       downloads and parses the source's XMLTV into cache_epgDir(source.id); progress.report(
'       stage, done, total) as in the Catalog worker. Skips when fresh (6 h) unless force.
' Pure helpers (any thread):
'   epg_nowNextOf(programmes, nowSec) -> { now, next } (each Programme or invalid)
'   epg_progress(programme, nowSec) -> 0..1 through the programme
'   epg_canCatchUp(channel, programme, nowSec) -> true when the channel archives (archive,
'       archiveDays) and the programme ended within the archive window
'   epg_window(nowSec, hours) -> { from, to } a guide window starting on the half hour before now

function epg_range(source as object, channels as object, fromSec as integer, toSec as integer) as object
    return { ok: true, data: {} }
end function

function epg_nowNext(source as object, channels as object, nowSec as integer) as object
    return { ok: true, data: {} }
end function

function epg_ingest(source as object, force as boolean, progress as object) as object
    return { ok: true, data: { channels: 0, programmes: 0 } }
end function

function epg_nowNextOf(programmes as object, nowSec as integer) as object
    return { now: invalid, next: invalid }
end function

function epg_progress(programme as object, nowSec as integer) as float
    return 0
end function

function epg_canCatchUp(channel as object, programme as object, nowSec as integer) as boolean
    return false
end function

function epg_window(nowSec as integer, hours as integer) as object
    start = nowSec - (nowSec mod 1800)
    return { from: start, to: start + hours * 3600 }
end function
