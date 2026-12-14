sub init()
    m.iconPoster = m.top.findNode("iconPoster")
    m.titleLabel = m.top.findNode("titleLabel")
    m.messageLabel = m.top.findNode("messageLabel")
    m.button = m.top.findNode("button")
    th_font(m.titleLabel, "headline", true)
    th_font(m.messageLabel, "body", false)
    m.button.observeField("selected", "es_onButton")
    m.top.observeField("focusedChild", "es_onFocus")
    es_layout()
end sub

sub es_layout()
    c = th_colors()
    w = m.top.width
    m.iconPoster.uri = th_icon(m.top.icon)
    m.iconPoster.blendColor = c.fgSubtle
    m.iconPoster.translation = [(w - 72) / 2, 0]
    m.titleLabel.text = m.top.title
    m.titleLabel.color = c.fg
    m.titleLabel.width = w
    m.titleLabel.translation = [0, 96]
    titleH = m.titleLabel.boundingRect().height
    m.messageLabel.text = m.top.message
    m.messageLabel.color = c.fgMuted
    m.messageLabel.width = w
    m.messageLabel.translation = [0, 96 + titleH + 16]
    msgH = m.messageLabel.boundingRect().height
    m.button.text = m.top.actionLabel
    m.button.visible = m.top.actionLabel <> ""
    m.button.translation = [(w - m.button.width) / 2, 96 + titleH + 16 + msgH + 40]
end sub

' Focus on the EmptyState goes to its button when it has one.
sub es_onFocus()
    if m.top.hasFocus() and m.button.visible then m.button.setFocus(true)
end sub

sub es_onButton()
    m.top.action = true
end sub
