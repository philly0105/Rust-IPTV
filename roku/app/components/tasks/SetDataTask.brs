' SetDataTask (owner: settings). See SetDataTask.xml.

sub init()
    m.top.functionName = "sdt_run"
end sub

sub sdt_run()
    op = m.top.op
    ok = false
    if op = "clearCache" then
        cache_clearAll()
        ok = true
    end if
    m.top.done = { op: op, ok: ok }
end sub
