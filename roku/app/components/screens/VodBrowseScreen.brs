' VodBrowseScreen (owner: vod). STUB from the foundation commit.
' Category list and poster grid (PosterItem) for movies or series; OK pushes MovieDetailScreen or
' SeriesDetailScreen.
' params: { kind: "movie" | "series" } (from the rail), plus { sourceId?, groupIndex? }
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
    m.title.text = str_t("nav.movies")
    m.empty.icon = "movies"
    m.empty.title = str_t("common.comingSoon")
    m.empty.message = str_t("common.comingSoonBody")
    m.top.hints = [nav_hint(str_t("hint.left"), str_t("hint.menu")), nav_hint(str_t("hint.back"), str_t("nav.home"))]
    m.top.observeField("focusedChild", "onFocusChange")
end sub

sub onShow(params as object)
    if u_str(params.kind) = "series" then m.title.text = str_t("nav.series")
end sub

sub onHide()
end sub

sub onFocusChange()
    ' A stub has nothing focusable: focus stays on the root, and Left/Back reach MainScene.
end sub
