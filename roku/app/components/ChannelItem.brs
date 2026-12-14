sub init()
    m.logo = m.top.FindNode("logo")
    m.name = m.top.FindNode("name")
    m.now = m.top.FindNode("now")
end sub

sub onContent()
    c = m.top.itemContent
    if c = invalid then return
    m.name.text = c.title
    m.now.text = c.description
    m.logo.uri = c.hdPosterUrl
end sub

sub onFocus()
    if m.top.focusPercent > 0.5 then
        m.now.color = "0xD6DCE6FF"
    else
        m.now.color = "0x9AA3B2FF"
    end if
end sub
