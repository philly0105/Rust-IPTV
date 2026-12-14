' SourceEditorScreen (owner: sources). STUB from the foundation commit.
' Fields by on-screen keyboard (KeyboardDialog, secure for passwords), Save checks the source with
' cat_send "sync" before keeping it.
' params: { sourceId } to edit, or { type: "m3u" | "xtream" | "stalker" } for a new one; pushed.
' result on close: { saved: true, sourceId } or {}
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
    m.title.text = str_t("screen.sourceEditor")
    m.empty.icon = "sources"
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
