' WelcomeScreen (owner: sources): first run. Two choices side by side (Left/Right), the demo
' button under them (Down). A source saved by the phone or the editor takes the person Home.
' params: {} ; the root when there are no sources (no nav rail; Back asks to exit)

sub init()
    c = th_colors()
    m.title = m.top.findNode("title")
    m.body = m.top.findNode("body")
    m.phoneCard = m.top.findNode("phoneCard")
    m.remoteCard = m.top.findNode("remoteCard")
    m.demoButton = m.top.findNode("demoButton")
    th_font(m.title, "display", true)
    th_font(m.body, "title", false)
    m.title.color = c.fg
    m.body.color = c.fgMuted
    m.title.text = src_t("welcome.title")
    m.body.text = src_t("welcome.body")
    m.phoneCard.title = src_t("welcome.phone")
    m.phoneCard.text = src_t("welcome.phoneHint")
    m.phoneCard.badge = src_t("welcome.recommended")
    m.remoteCard.title = src_t("welcome.remote")
    m.remoteCard.text = src_t("welcome.remoteHint")
    m.demoButton.text = src_t("welcome.demo")
    m.demoButton.translation = [(1920 - m.demoButton.width) / 2, 812]
    m.phoneCard.observeField("selected", "wel_onPhone")
    m.remoteCard.observeField("selected", "wel_onRemote")
    m.demoButton.observeField("selected", "wel_onDemo")
    m.lastCard = m.phoneCard
    m.top.hints = [nav_hint(str_t("hint.ok"), src_t("hint.choose")), nav_hint(str_t("hint.back"), str_t("common.exit"))]
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onShow(params as object)
    p = u_aa(params)
    if p.returning = true then
        if u_aa(p.result).saved = true or st_sources().Count() > 0 then nav_go("home")
        return
    end if
    m.phoneCard.setFocus(true)
end sub

sub onHide()
end sub

sub onFocusChange()
    if m.top.hasFocus() then m.phoneCard.setFocus(true)
end sub

sub wel_onPhone()
    nav_push("PhoneAddScreen", {})
end sub

sub wel_onRemote()
    nav_push("SourceEditorScreen", {})
end sub

' Adds the demo source and goes Home, so the app can be tried before adding a provider.
sub wel_onDemo()
    st_saveSource(mdl_demoSource())
    nav_go("home")
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" and m.phoneCard.isInFocusChain() then
        m.remoteCard.setFocus(true)
        return true
    end if
    if key = "left" and m.remoteCard.isInFocusChain() then
        m.phoneCard.setFocus(true)
        return true
    end if
    if key = "down" and not m.demoButton.isInFocusChain() then
        m.lastCard = m.phoneCard
        if m.remoteCard.isInFocusChain() then m.lastCard = m.remoteCard
        m.demoButton.setFocus(true)
        return true
    end if
    if key = "up" and m.demoButton.isInFocusChain() then
        m.lastCard.setFocus(true)
        return true
    end if
    if key = "left" or key = "right" or key = "up" or key = "down" then return true
    return false
end function
