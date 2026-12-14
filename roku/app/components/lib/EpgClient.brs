' EpgClient.brs: the guide worker's client, the same pattern as cat_send (design.md, Guide).
' Needs Util.brs and CatalogClient.brs. Epg.brs must not define these two names.
'
'   reqId = epg_send("nowNext", { sourceId, channels }, m.top, "onNowNext")
'
' Ops: range { sourceId, channels, from, to, fetch?, fetchMax? } -> { channelId: [Programme] },
'      nowNext { sourceId, channels, fetch?, fetchMax? } -> { channelId: { now, next } },
'      ingest { sourceId, force } -> { channels, programmes }.
' fetch (default true) lets the worker ask the provider for channels with no cached listing, at
' most fetchMax (default 12) per request; with fetch false those channels are left out of data.
' `channels` is an array of Channel (EpgTask needs id, epgId and the provider fields).

function epg_send(op as string, args as object, observer as object, callback as string) as string
    return cat_sendTo(m.global.epg, op, args, observer, callback)
end function

sub epg_cancel(reqId as string)
    cat_cancel(reqId)
end sub
