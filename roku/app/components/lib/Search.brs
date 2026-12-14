' Search.brs (prefix srch_, owner: home): the search index and matching (design.md, Catalog worker
' op "search"). CatalogTask calls srch_writeIndex after every successful sync and srch_search for
' the "search" op; both run on the worker thread. Needs Util.brs, Model.brs, Cache.brs.
'
' STUB from the foundation commit: the signatures below are final; the bodies find nothing
' until the home work lands.
'
'   srch_writeIndex(source) -> { ok, data: { lines } }
'       builds search.txt for the source from its cached catalog (cache_groups/cache_items):
'       one line per item "kind \t id \t groupIndex \t name" (cache_writeText)
'   srch_search(query, sources, limit) -> { ok, data: [{ ref, kind, name, sourceId, groupIndex,
'       item }] } across the given sources ([Source]), best matches first, at most `limit`
'   srch_normalize(text) -> string   lowercased, accents folded (mdl_words), for matching

function srch_writeIndex(source as object) as object
    return { ok: true, data: { lines: 0 } }
end function

function srch_search(query as string, sources as object, limit as integer) as object
    return { ok: true, data: [] }
end function

function srch_normalize(text as string) as string
    return LCase(text)
end function
