' SettingsScreen (owner: settings). STUB from the foundation commit.
' Playback, start screen, time format, quality filter, accent colour (st_setSetting("accent", id)
' and m.global.accent = id), parental controls, data (st_usage, st_clearAll, cache_clearAll).
' params: {} (none)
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
    m.title.text = str_t("nav.settings")
    m.empty.icon = "settings"
    m.empty.title = str_t("common.comingSoon")
    m.empty.message = str_t("common.comingSoonBody")
    m.top.hints = [nav_hint(str_t("hint.left"), str_t("hint.menu")), nav_hint(str_t("hint.back"), str_t("nav.home"))]
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onShow(params as object)
end sub

sub onHide()
end sub

sub onFocusChange()
    ' A stub has nothing focusable: focus stays on the root, and Left/Back reach MainScene.
end sub
