' MovieDetailScreen (owner: vod). STUB from the foundation commit.
' Backdrop, plot, Play / Resume / Mark watched / My List (movieInfo via cat_send); playback
' with nav_play({ mode: "vod", startPosition, ... }).
' params: { sourceId, item (Movie) }; pushed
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
    m.title.text = str_t("screen.movieDetail")
    m.empty.icon = "movies"
    m.empty.title = str_t("common.comingSoon")
    m.empty.message = str_t("common.comingSoonBody")
    m.top.hints = [nav_hint(str_t("hint.back"), str_t("common.back"))]
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onShow(params as object)
end sub

sub onHide()
end sub

sub onFocusChange()
    ' A stub has nothing focusable: focus stays on the root, and Left/Back reach MainScene.
end sub
