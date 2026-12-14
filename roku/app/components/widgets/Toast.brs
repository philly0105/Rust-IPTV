sub init()
    m.box = m.top.findNode("box")
    m.bg = m.top.findNode("bg")
    m.stripe = m.top.findNode("stripe")
    m.label = m.top.findNode("label")
    m.timer = m.top.findNode("timer")
    m.fadeIn = m.top.findNode("fadeIn")
    m.fadeOut = m.top.findNode("fadeOut")
    th_font(m.label, "body", false)
    m.timer.observeField("fire", "to_hide")
end sub

sub to_show()
    msg = m.top.message
    if type(msg) <> "roAssociativeArray" then return
    text = msg.text
    if type(text) <> "roString" and type(text) <> "String" then return
    if text = "" then return
    c = th_colors()
    m.bg.blendColor = c.surface3
    m.label.color = c.fg
    kind = msg.kind
    if kind = "error" then
        m.stripe.color = c.danger
    else if kind = "success" then
        m.stripe.color = c.success
    else
        m.stripe.color = c.accent
    end if
    m.label.text = text
    m.fadeOut.control = "stop"
    if m.box.opacity < 1 then m.fadeIn.control = "start"
    m.timer.control = "stop"
    m.timer.control = "start"
end sub

sub to_hide()
    m.fadeOut.control = "start"
end sub
