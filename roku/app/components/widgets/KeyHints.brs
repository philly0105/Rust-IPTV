sub init()
    m.row = m.top.findNode("row")
end sub

sub kh_build()
    m.row.removeChildrenIndex(m.row.getChildCount(), 0)
    c = th_colors()
    hints = m.top.hints
    if type(hints) <> "roArray" then return
    for each h in hints
        if type(h) = "roAssociativeArray" then
            pair = m.row.createChild("LayoutGroup")
            pair.layoutDirection = "horiz"
            pair.itemSpacings = [10]
            pair.vertAlignment = "center"
            chip = pair.createChild("Group")
            keyLabel = CreateObject("roSGNode", "Label")
            th_font(keyLabel, "caption", true)
            keyLabel.text = h.key
            keyLabel.color = c.fg
            w = keyLabel.boundingRect().width + 20
            if w < 40 then w = 40
            plate = chip.createChild("Poster")
            plate.uri = th_image("fill")
            plate.width = w
            plate.height = 36
            plate.blendColor = c.surface3
            keyLabel.width = w
            keyLabel.height = 36
            keyLabel.horizAlign = "center"
            keyLabel.vertAlign = "center"
            chip.appendChild(keyLabel)
            text = pair.createChild("Label")
            th_font(text, "caption", false)
            text.text = h.label
            text.color = c.fgSubtle
        end if
    end for
end sub
