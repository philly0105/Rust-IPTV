' HomeRail (owner: home): see HomeRail.xml.

sub init()
    m.titleLabel = m.top.findNode("titleLabel")
    m.clip = m.top.findNode("clip")
    m.strip = m.top.findNode("strip")
    m.slide = m.top.findNode("slide")
    m.slideInterp = m.top.findNode("slideInterp")
    th_font(m.titleLabel, "title", true)
    m.titleLabel.color = th_colors().fg
    m.cards = []
    m.models = []
    m.offset = 0
    m.first = 0
    m.top.observeField("focusedChild", "hr_paintFocus")
    hr_layout()
end sub

sub hr_title()
    m.titleLabel.text = m.top.title
end sub

sub hr_layout()
    m.met = home_cardMetrics(m.top.cardType)
    m.visible = home_visibleCount(m.top.viewWidth, m.met.w, m.met.stride)
    m.titleLabel.width = m.top.clipWidth
    m.clip.clippingRect = [-12, -12, m.top.clipWidth + 12, m.met.total + 24]
    m.top.railHeight = home_railHeight(m.top.cardType)
    offset = home_railOffset(m.top.focusIndex, m.offset, m.visible, m.models.Count())
    hr_scrollTo(offset, false)
    hr_paintFocus()
end sub

' New items: cards are reused, focus stays on the same item when it is still there.
sub hr_items()
    items = u_arr(m.top.items)
    oldKey = ""
    i = m.top.focusIndex
    if i >= 0 and i < m.models.Count() then oldKey = u_str(m.models[i].key)
    m.models = items
    index = -1
    for i = 0 to items.Count() - 1
        if oldKey <> "" and u_str(items[i].key) = oldKey then index = i
    end for
    if index < 0 then index = u_clamp(m.top.focusIndex, 0, u_clamp(items.Count() - 1, 0, 100000))
    m.top.focusIndex = index
    hr_scrollTo(home_railOffset(index, m.offset, m.visible, items.Count()), false)
    hr_paintFocus()
end sub

sub hr_jump()
    hr_focusAt(m.top.jumpTo, false)
end sub

sub hr_patch()
    p = m.top.patch
    if type(p) <> "roAssociativeArray" then return
    key = u_str(p.key)
    for i = 0 to m.models.Count() - 1
        if u_str(m.models[i].key) = key then
            merged = u_merge(m.models[i], u_aa(p.fields))
            m.models[i] = merged
            if i >= m.first and i < m.first + m.cards.Count() then m.cards[i mod m.cards.Count()].model = merged
        end if
    end for
end sub

' Moves focus to card `index` (clamped), sliding the strip when it leaves the view.
sub hr_focusAt(index as integer, animate as boolean)
    count = m.models.Count()
    if count = 0 then
        m.top.focusIndex = 0
        return
    end if
    index = u_clamp(index, 0, count - 1)
    m.top.focusIndex = index
    offset = home_railOffset(index, m.offset, m.visible, count)
    if offset <> m.offset then hr_scrollTo(offset, animate)
    hr_paintFocus()
end sub

sub hr_scrollTo(offset as integer, animate as boolean)
    target = [-offset * m.met.stride, 0]
    m.slide.control = "stop"
    hr_bindCards(offset, animate)
    m.offset = offset
    if animate then
        m.slideInterp.keyValue = [m.strip.translation, target]
        m.slide.control = "start"
    else
        m.strip.translation = target
    end if
end sub

' Keep only two pages plus the peeking cards. A page jump needs both the old and new
' positions during the slide. Each item keeps its slot until it leaves that window.
sub hr_bindCards(offset as integer, animate as boolean)
    count = m.models.Count()
    size = u_clamp(2 * m.visible + 2, 0, count)
    first = offset
    if animate and m.offset < first then first = m.offset
    first = u_clamp(first, 0, count - size)
    while m.cards.Count() > size
        m.strip.removeChild(m.cards.Pop())
    end while
    while m.cards.Count() < size
        card = m.strip.createChild("HomeCard")
        card.showImage = true
        m.cards.Push(card)
    end while
    for i = first to first + size - 1
        if not animate or i < m.first or i >= m.first + size then
            card = m.cards[i mod size]
            card.cardType = m.top.cardType
            card.translation = [i * m.met.stride, 0]
            card.model = m.models[i]
        end if
    end for
    m.first = first
end sub

sub hr_paintFocus()
    hasFocus = m.top.hasFocus()
    index = m.top.focusIndex
    size = m.cards.Count()
    for i = m.first to m.first + size - 1
        want = hasFocus and i = index
        card = m.cards[i mod size]
        if card.focused <> want then card.focused = want
    end for
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    count = m.models.Count()
    index = m.top.focusIndex
    if key = "right" then
        if index < count - 1 then hr_focusAt(index + 1, true)
        return true
    else if key = "left" then
        if index > 0 then
            hr_focusAt(index - 1, true)
            return true
        end if
        return false
    else if key = "fastforward" then
        hr_focusAt(index + m.visible, true)
        return true
    else if key = "rewind" then
        hr_focusAt(index - m.visible, true)
        return true
    else if key = "OK" then
        if count > 0 then m.top.selected = index
        return true
    else if key = "play" then
        if count > 0 then m.top.played = index
        return true
    end if
    return false
end function
