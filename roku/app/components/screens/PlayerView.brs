' PlayerView (owner: live). STUB from the foundation commit: shows the request's title and
' closes on Back. See PlayerView.xml for the contract; the real one follows design.md, Playback
' and Remote control model (zapping, banner, overlays, tracks, sleep timer, resume, Up next).

sub init()
    m.title = m.top.findNode("title")
    m.subtitle = m.top.findNode("subtitle")
    th_font(m.title, "headline", true)
    th_font(m.subtitle, "body", false)
    c = th_colors()
    m.title.color = c.fg
    m.subtitle.color = c.fgMuted
    m.request = invalid
end sub

sub play(request as object)
    m.request = request
    m.title.text = u_str(request.title)
    m.subtitle.text = str_t("common.comingSoon")
    m.top.state = "idle"
end sub

sub stop()
    m.top.state = "idle"
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" then
        result = {}
        if m.request <> invalid then result = { item: m.request.item, index: m.request.index }
        m.top.result = result
        m.top.close = true
    end if
    return true
end function
