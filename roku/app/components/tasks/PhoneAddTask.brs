' "Add from phone" web server (owner: sources). STUB: reports that it isn't available yet.
' The real one listens with roStreamSocket on the LAN address (roDeviceInfo.GetIPAddrs), serves a
' small form, parses the POST with u_decode, sets `submitted`, and never logs what was typed.

sub init()
    m.top.functionName = "pat_run"
end sub

sub pat_run()
    m.top.error = "unsupported"
end sub
