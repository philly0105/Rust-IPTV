sub init()
    m.top.buttons = ["OK", "Cancel"]
    m.top.observeField("buttonSelected", "kd_onButton")
    m.top.observeField("wasClosed", "kd_onClosed")
    m.done = false
end sub

sub kd_secure()
    editBox = m.top.textEditBox
    if editBox <> invalid then editBox.secureMode = m.top.secure
end sub

sub kd_onButton()
    if m.done then return
    m.done = true
    if m.top.buttonSelected = 0 then
        m.top.submitted = m.top.text
    else
        m.top.canceled = true
    end if
    m.top.close = true
end sub

sub kd_onClosed()
    if m.done then return
    m.done = true
    m.top.canceled = true
end sub
