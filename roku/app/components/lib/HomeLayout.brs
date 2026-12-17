' HomeLayout.brs (prefix home_, owner: home): card sizes and the scrolling maths of Home's rails
' and pages, shared by HomeRail, HomeCard and the three screens. Pure; needs Util.brs.

' The size of a card: { w, h (the image or tile), total (with the text under it), stride (card
' plus gap) }. cardType "poster" (2:3 with title and subtitle under it) or "channel" (a tile with
' the logo, name and what's on).
function home_cardMetrics(cardType as string) as object
    if cardType = "channel" then return { w: 320, h: 180, total: 180, stride: 344 }
    return { w: 176, h: 264, total: 336, stride: 200 }
end function

' A rail's height: title, gap, cards.
function home_railHeight(cardType as string) as integer
    return 56 + home_cardMetrics(cardType).total
end function

' Cards that fit wholly in a rail `viewWidth` wide with cards `stride` apart (card + gap).
function home_visibleCount(viewWidth as dynamic, cardW as dynamic, stride as dynamic) as integer
    if stride <= 0 then return 1
    n = Int((viewWidth - cardW) / stride) + 1
    if n < 1 then n = 1
    return n
end function

' The first card shown so that `index` stays in view, moving as little as possible from
' `offset`. 0 when everything fits.
function home_railOffset(index as integer, offset as integer, visible as integer, count as integer) as integer
    if count <= visible then return 0
    if index < offset then offset = index
    if index > offset + visible - 1 then offset = index - visible + 1
    return u_clamp(offset, 0, count - visible)
end function

' The page's y so that a row at `rowY` (page coordinates), `rowH` tall, is in view: 0 while it
' fits above `bottomY` unscrolled, else the row's top at `topY`.
function home_pageY(rowY as dynamic, rowH as dynamic, topY as dynamic, bottomY as dynamic) as integer
    if rowY + rowH <= bottomY then return 0
    return Int(topY - rowY)
end function
