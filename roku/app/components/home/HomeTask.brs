' HomeTask (owner: home): see HomeTask.xml. Logs counts only, never names or URLs.

sub init()
    m.top.functionName = "home_taskRun"
end sub

sub home_taskRun()
    out = invalid
    try
        out = home_load(u_aa(m.top.request))
    catch e
        print "HomeTask: load failed (error "; e.number; ")"
        out = { error: true, lists: {}, recent: { movie: [], series: [] }, missing: [] }
    end try
    m.top.result = out
end sub
