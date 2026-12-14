' WelcomeScreen (owner: sources). STUB from the foundation commit.
' First start: add a source (keyboard or phone) or try the demo (st_saveSource(mdl_demoSource())),
' then nav_go("home").
' params: {} ; the root when there are no sources (no nav rail; Back asks to exit)
'
' Screen interface (design.md): MainScene calls onShow(params) when this screen comes to the top
' (params.returning = true and params.result when a screen above it closed or the player
' stopped) and onHide() before something covers it. Focus: when focus lands on the screen root,
' move it to the default child (the focusedChild observer below).

sub init()
    m.title = m.top.findNode("title")
    m.empty = m.top.findNode("empty")
    th_font(m.title, "headline", true)
    m.title.color = th_colors().fg
    m.title.text = str_t("screen.welcome")
    m.empty.icon = "home"
    m.empty.title = str_t("common.comingSoon")
    m.empty.message = str_t("common.comingSoonBody")
    m.empty.actionLabel = str_t("welcome.tryDemo")
    m.empty.observeField("action", "onTryDemo")
    m.top.hints = [nav_hint(str_t("hint.ok"), str_t("welcome.tryDemo")), nav_hint(str_t("hint.back"), str_t("common.exit"))]
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onShow(params as object)
end sub

sub onHide()
end sub

sub onFocusChange()
    if m.top.hasFocus() then m.empty.setFocus(true)
end sub

' The stub's one working path: add the demo source and go Home, so every screen can be tried.
sub onTryDemo()
    st_saveSource(mdl_demoSource())
    nav_go("home")
end sub
