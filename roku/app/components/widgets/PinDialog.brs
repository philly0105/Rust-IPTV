sub init()
    m.top.buttons = ["OK", "Cancel"]
    m.top.observeField("buttonSelected", "pd_onButton")
    m.top.observeField("wasClosed", "pd_onClosed")
    m.done = false
    pd_length()
end sub

sub pd_length()
    pad = m.top.pinPad
    if pad <> invalid then pad.pinLength = m.top.pinLength
end sub

sub pd_onButton()
    if m.done then return
    if m.top.buttonSelected = 0 then
        if Len(m.top.pin) < m.top.pinLength then return
        m.done = true
        m.top.submitted = m.top.pin
    else
        m.done = true
        m.top.canceled = true
    end if
    m.top.close = true
end sub

sub pd_onClosed()
    if m.done then return
    m.done = true
    m.top.canceled = true
end sub
