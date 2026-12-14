' Xmltv.brs (prefix xmltv_, owner: epg): chunked XMLTV parser (design.md, Guide). It keeps only
' channels present in the source and programmes in now - 1 day .. now + 3 days. Gzipped XMLTV is
' not supported: report error code "gzip".
'
' STUB from the foundation commit: the signatures below are final; the bodies do nothing useful
' until the epg work lands.
'
'   p = xmltv_newParser(channelIds, fromSec, toSec)
'       channelIds: { xmltvChannelId: true } of the channels to keep; fromSec/toSec the window.
'   xmltv_feed(p, chunk)      feed the next piece of the file (any split point, even mid-tag)
'   xmltv_finish(p) -> { ok, data: { channelId: [Programme { start, stop, title, desc }] }, error }
'       programmes sorted by start; error { code: "parse" | "gzip", message } when it failed
'   xmltv_parseTime("20241213120000 +0100") -> unix seconds (UTC), 0 when unreadable

function xmltv_newParser(channelIds as object, fromSec as integer, toSec as integer) as object
    return { channelIds: channelIds, fromSec: fromSec, toSec: toSec, out: {}, rest: "", error: invalid }
end function

sub xmltv_feed(p as object, chunk as string)
end sub

function xmltv_finish(p as object) as object
    return { ok: true, data: p.out }
end function

function xmltv_parseTime(text as string) as integer
    return 0
end function
