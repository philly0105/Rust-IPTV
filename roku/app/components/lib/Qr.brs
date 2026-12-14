' Qr.brs (prefix qr_, owner: sources): a QR code encoder for the "Add from phone" address. Byte
' mode, error correction level M, versions 1 to 10 (up to 213 bytes; "http://192.168.1.60:8888/
' 123456" needs version 3). It follows ISO/IEC 18004 the way Project Nayuki's reference encoder
' does, mask choice included, and tests/qr.test.brs checks it against encodings from that encoder
' and from segno (tests/fixtures/qr.json, made by scripts/make-qr-fixtures.py). Pure BrightScript
' with no SceneGraph, so PhoneAddTask runs it off the render thread.
'
'   qr_encode(text) -> { size, rows } or invalid when the text is too long
'       rows: `size` strings of "1" (dark) and "0" (light), the quiet zone not included
'   qr_encodeMask(text, mask) -> the same with mask 0..7 forced (-1 picks the best, as qr_encode)

function qr_encode(text as string) as dynamic
    return qr_encodeMask(text, -1)
end function

function qr_encodeMask(text as string, mask as integer) as dynamic
    data = CreateObject("roByteArray")
    data.FromAsciiString(text)
    n = data.Count()
    version = 0
    for v = 1 to 10
        if 4 + qr_countBits(v) + 8 * n <= qr_dataCodewords(v) * 8 then
            version = v
            exit for
        end if
    end for
    if version = 0 then return invalid

    q = qr_newMatrix(version)
    qr_drawFunctionPatterns(q)
    qr_drawCodewords(q, qr_addEcc(qr_dataBytes(data, version), version))
    if mask < 0 or mask > 7 then
        best = 0
        bestScore = -1
        for k = 0 to 7
            qr_applyMask(q, k)
            qr_drawFormat(q, k)
            score = qr_penalty(q)
            if bestScore < 0 or score < bestScore then
                best = k
                bestScore = score
            end if
            qr_applyMask(q, k)
        end for
        mask = best
    end if
    qr_applyMask(q, mask)
    qr_drawFormat(q, mask)
    return { size: q.size, rows: qr_rows(q), version: version, mask: mask }
end function

' ---- tables (level M) --------------------------------------------------------------------------

function qr_rawCodewords(v as integer) as integer
    return [26, 44, 70, 100, 134, 172, 196, 242, 292, 346][v - 1]
end function

function qr_eccPerBlock(v as integer) as integer
    return [10, 16, 26, 18, 24, 16, 18, 22, 22, 26][v - 1]
end function

function qr_numBlocks(v as integer) as integer
    return [1, 1, 1, 2, 2, 4, 4, 4, 5, 5][v - 1]
end function

function qr_dataCodewords(v as integer) as integer
    return qr_rawCodewords(v) - qr_eccPerBlock(v) * qr_numBlocks(v)
end function

' Bits of the byte-mode character count: 8 up to version 9, 16 from version 10.
function qr_countBits(v as integer) as integer
    if v < 10 then return 8
    return 16
end function

' ---- data --------------------------------------------------------------------------------------

' Mode, count, bytes, terminator and padding as the version's data codewords.
function qr_dataBytes(data as object, version as integer) as object
    bits = []
    qr_appendBits(bits, 4, 4)
    qr_appendBits(bits, data.Count(), qr_countBits(version))
    for each b in data
        qr_appendBits(bits, b, 8)
    end for
    capacity = qr_dataCodewords(version) * 8
    terminator = capacity - bits.Count()
    if terminator > 4 then terminator = 4
    qr_appendBits(bits, 0, terminator)
    qr_appendBits(bits, 0, (8 - bits.Count() mod 8) mod 8)
    out = []
    i = 0
    while i < bits.Count()
        b = 0
        for j = 0 to 7
            b = b * 2 + bits[i + j]
        end for
        out.Push(b)
        i = i + 8
    end while
    padByte = 236
    while out.Count() < qr_dataCodewords(version)
        out.Push(padByte)
        if padByte = 236 then
            padByte = 17
        else
            padByte = 236
        end if
    end while
    return out
end function

sub qr_appendBits(bits as object, value as integer, count as integer)
    for i = count - 1 to 0 step -1
        bits.Push((value >> i) and 1)
    end for
end sub

' Splits the data into blocks, adds each block's Reed-Solomon codewords and interleaves them.
function qr_addEcc(data as object, version as integer) as object
    numBlocks = qr_numBlocks(version)
    eccLen = qr_eccPerBlock(version)
    raw = qr_rawCodewords(version)
    numShort = numBlocks - raw mod numBlocks
    shortLen = raw \ numBlocks
    divisor = qr_rsDivisor(eccLen)
    blocks = []
    k = 0
    for i = 0 to numBlocks - 1
        datLen = shortLen - eccLen
        if i >= numShort then datLen = datLen + 1
        dat = []
        for j = 0 to datLen - 1
            dat.Push(data[k + j])
        end for
        k = k + datLen
        ecc = qr_rsRemainder(dat, divisor)
        if i < numShort then dat.Push(0)
        for each e in ecc
            dat.Push(e)
        end for
        blocks.Push(dat)
    end for
    out = []
    for i = 0 to blocks[0].Count() - 1
        for j = 0 to numBlocks - 1
            if i <> shortLen - eccLen or j >= numShort then out.Push(blocks[j][i])
        end for
    end for
    return out
end function

' ---- Reed-Solomon over GF(256), polynomial 0x11D ----------------------------------------------

function qr_xor(a as integer, b as integer) as integer
    return (a or b) and not (a and b)
end function

function qr_gf() as object
    if m.qrGf <> invalid then return m.qrGf
    expT = []
    logT = []
    for i = 0 to 255
        logT.Push(0)
    end for
    x = 1
    for i = 0 to 254
        expT.Push(x)
        logT[x] = i
        x = x * 2
        if x >= 256 then x = qr_xor(x, 285)
    end for
    m.qrGf = { exp: expT, log: logT }
    return m.qrGf
end function

function qr_mul(a as integer, b as integer) as integer
    if a = 0 or b = 0 then return 0
    gf = qr_gf()
    return gf.exp[(gf.log[a] + gf.log[b]) mod 255]
end function

' The generator polynomial of a degree, highest coefficient first and the leading 1 left out.
function qr_rsDivisor(degree as integer) as object
    out = []
    for i = 1 to degree - 1
        out.Push(0)
    end for
    out.Push(1)
    root = 1
    for i = 0 to degree - 1
        for j = 0 to degree - 1
            out[j] = qr_mul(out[j], root)
            if j + 1 < degree then out[j] = qr_xor(out[j], out[j + 1])
        end for
        root = qr_mul(root, 2)
    end for
    return out
end function

' The Reed-Solomon codewords of a block. The loop inlines qr_mul and qr_xor: it is the encoder's
' hot path.
function qr_rsRemainder(data as object, divisor as object) as object
    gf = qr_gf()
    expT = gf.exp
    logT = gf.log
    n = divisor.Count()
    divLog = []
    for each d in divisor
        divLog.Push(logT[d])
    end for
    out = []
    for i = 1 to n
        out.Push(0)
    end for
    for each b in data
        a = out[0]
        factor = (b or a) and not (b and a)
        out.Shift()
        out.Push(0)
        if factor <> 0 then
            fLog = logT[factor]
            for i = 0 to n - 1
                if divisor[i] <> 0 then
                    p = expT[(divLog[i] + fLog) mod 255]
                    o = out[i]
                    out[i] = (o or p) and not (o and p)
                end if
            end for
        end if
    end for
    return out
end function

' ---- the matrix --------------------------------------------------------------------------------

' { version, size, m: [0|1], f: [boolean] } with m and f indexed y * size + x; f marks function
' modules (finders, timing, alignment, format and version areas), which masks leave alone.
function qr_newMatrix(version as integer) as object
    size = version * 4 + 17
    mods = []
    fn = []
    for i = 0 to size * size - 1
        mods.Push(0)
        fn.Push(false)
    end for
    return { version: version, size: size, m: mods, f: fn }
end function

sub qr_setFunction(q as object, x as integer, y as integer, dark as boolean)
    i = y * q.size + x
    if dark then
        q.m[i] = 1
    else
        q.m[i] = 0
    end if
    q.f[i] = true
end sub

sub qr_drawFunctionPatterns(q as object)
    size = q.size
    for i = 0 to size - 1
        qr_setFunction(q, 6, i, i mod 2 = 0)
        qr_setFunction(q, i, 6, i mod 2 = 0)
    end for
    qr_drawFinder(q, 3, 3)
    qr_drawFinder(q, size - 4, 3)
    qr_drawFinder(q, 3, size - 4)
    centers = qr_alignmentPositions(q.version)
    last = centers.Count() - 1
    for i = 0 to last
        for j = 0 to last
            corner = (i = 0 and j = 0) or (i = 0 and j = last) or (i = last and j = 0)
            if not corner then qr_drawAlignment(q, centers[i], centers[j])
        end for
    end for
    qr_drawFormat(q, 0)
    qr_drawVersion(q)
end sub

sub qr_drawFinder(q as object, cx as integer, cy as integer)
    for dy = -4 to 4
        for dx = -4 to 4
            d = qr_max(Abs(dx), Abs(dy))
            x = cx + dx
            y = cy + dy
            if x >= 0 and x < q.size and y >= 0 and y < q.size then qr_setFunction(q, x, y, d <> 2 and d <> 4)
        end for
    end for
end sub

sub qr_drawAlignment(q as object, cx as integer, cy as integer)
    for dy = -2 to 2
        for dx = -2 to 2
            qr_setFunction(q, cx + dx, cy + dy, qr_max(Abs(dx), Abs(dy)) <> 1)
        end for
    end for
end sub

function qr_max(a as integer, b as integer) as integer
    if a > b then return a
    return b
end function

' Centre coordinates of the alignment patterns ([] for version 1).
function qr_alignmentPositions(version as integer) as object
    if version = 1 then return []
    count = version \ 7 + 2
    stepBy = (version * 8 + count * 3 + 5) \ (count * 4 - 4) * 2
    out = [6]
    p = version * 4 + 17 - 7
    while out.Count() < count
        out.Push(0)
        for i = out.Count() - 1 to 2 step -1
            out[i] = out[i - 1]
        end for
        out[1] = p
        p = p - stepBy
    end while
    return out
end function

' The 15 format bits (level M, the mask) in both copies, plus the dark module.
sub qr_drawFormat(q as object, mask as integer)
    data = mask
    acc = data
    for i = 0 to 9
        acc = qr_xor(acc * 2, (acc >> 9) * 1335)
    end for
    bits = qr_xor((data << 10) or acc, 21522)
    size = q.size
    for i = 0 to 5
        qr_setFunction(q, 8, i, qr_bit(bits, i))
    end for
    qr_setFunction(q, 8, 7, qr_bit(bits, 6))
    qr_setFunction(q, 8, 8, qr_bit(bits, 7))
    qr_setFunction(q, 7, 8, qr_bit(bits, 8))
    for i = 9 to 14
        qr_setFunction(q, 14 - i, 8, qr_bit(bits, i))
    end for
    for i = 0 to 7
        qr_setFunction(q, size - 1 - i, 8, qr_bit(bits, i))
    end for
    for i = 8 to 14
        qr_setFunction(q, 8, size - 15 + i, qr_bit(bits, i))
    end for
    qr_setFunction(q, 8, size - 8, true)
end sub

' The 18 version bits, from version 7 on.
sub qr_drawVersion(q as object)
    v = q.version
    if v < 7 then return
    acc = v
    for i = 0 to 11
        acc = qr_xor(acc * 2, (acc >> 11) * 7973)
    end for
    bits = (v << 12) or acc
    for i = 0 to 17
        dark = qr_bit(bits, i)
        a = q.size - 11 + i mod 3
        b = i \ 3
        qr_setFunction(q, a, b, dark)
        qr_setFunction(q, b, a, dark)
    end for
end sub

function qr_bit(x as integer, i as integer) as boolean
    return ((x >> i) and 1) <> 0
end function

' Places the codewords in the zigzag order, skipping function modules.
sub qr_drawCodewords(q as object, data as object)
    size = q.size
    total = data.Count() * 8
    i = 0
    right = size - 1
    while right >= 1
        if right = 6 then right = 5
        upward = ((right + 1) and 2) = 0
        for vert = 0 to size - 1
            for j = 0 to 1
                x = right - j
                if upward then
                    y = size - 1 - vert
                else
                    y = vert
                end if
                k = y * size + x
                if not q.f[k] and i < total then
                    q.m[k] = (data[i >> 3] >> (7 - (i and 7))) and 1
                    i = i + 1
                end if
            end for
        end for
        right = right - 2
    end while
end sub

' XORs a mask over the data modules (applying it twice undoes it).
sub qr_applyMask(q as object, mask as integer)
    mods = q.m
    for each k in qr_maskHits(q, mask)
        mods[k] = 1 - mods[k]
    end for
end sub

' The indices of the data modules a mask flips, worked out once per mask and kept on q.
function qr_maskHits(q as object, mask as integer) as object
    if q.hits = invalid then q.hits = {}
    key = mask.ToStr()
    hits = q.hits.Lookup(key)
    if type(hits) = "roArray" then return hits
    hits = []
    size = q.size
    fn = q.f
    for y = 0 to size - 1
        for x = 0 to size - 1
            k = y * size + x
            if not fn[k] then
                if qr_maskHit(mask, x, y) then hits.Push(k)
            end if
        end for
    end for
    q.hits[key] = hits
    return hits
end function

function qr_maskHit(mask as integer, x as integer, y as integer) as boolean
    if mask = 0 then return (x + y) mod 2 = 0
    if mask = 1 then return y mod 2 = 0
    if mask = 2 then return x mod 3 = 0
    if mask = 3 then return (x + y) mod 3 = 0
    if mask = 4 then return (x \ 3 + y \ 2) mod 2 = 0
    if mask = 5 then return (x * y) mod 2 + (x * y) mod 3 = 0
    if mask = 6 then return ((x * y) mod 2 + (x * y) mod 3) mod 2 = 0
    return ((x + y) mod 2 + (x * y) mod 3) mod 2 = 0
end function

' ---- mask choice -------------------------------------------------------------------------------

' The ISO 18004 penalty score of the matrix (lower is better): runs of five or more, 2x2 blocks,
' finder-like 1:1:3:1:1 patterns, and dark/light balance. This is Nayuki's run-history method with
' the history in h0..h6 (newest first) instead of an array, because it runs eight times per code.
function qr_penalty(q as object) as integer
    size = q.size
    mods = q.m
    result = 0
    for pass = 0 to 1
        for a = 0 to size - 1
            runColor = 0
            runLen = 0
            h0 = 0
            h1 = 0
            h2 = 0
            h3 = 0
            h4 = 0
            h5 = 0
            h6 = 0
            for b = 0 to size - 1
                if pass = 0 then
                    c = mods[a * size + b]
                else
                    c = mods[b * size + a]
                end if
                if c = runColor then
                    runLen = runLen + 1
                    if runLen = 5 then
                        result = result + 3
                    else if runLen > 5 then
                        result = result + 1
                    end if
                else
                    ' The run that just ended joins the history (the first one with the light
                    ' border before the line).
                    if h0 = 0 then runLen = runLen + size
                    h6 = h5
                    h5 = h4
                    h4 = h3
                    h3 = h2
                    h2 = h1
                    h1 = h0
                    h0 = runLen
                    if runColor = 0 then result = result + qr_finderCount(h0, h1, h2, h3, h4, h5, h6) * 40
                    runColor = c
                    runLen = 1
                end if
            end for
            ' End of the line: a dark last run joins the history, then the light border does.
            if runColor = 1 then
                if h0 = 0 then runLen = runLen + size
                h6 = h5
                h5 = h4
                h4 = h3
                h3 = h2
                h2 = h1
                h1 = h0
                h0 = runLen
                runLen = 0
            end if
            runLen = runLen + size
            if h0 = 0 then runLen = runLen + size
            h6 = h5
            h5 = h4
            h4 = h3
            h3 = h2
            h2 = h1
            h1 = h0
            h0 = runLen
            result = result + qr_finderCount(h0, h1, h2, h3, h4, h5, h6) * 40
        end for
    end for
    for y = 0 to size - 2
        row = y * size
        below = row + size
        for x = 0 to size - 2
            c = mods[row + x]
            if c = mods[row + x + 1] and c = mods[below + x] and c = mods[below + x + 1] then result = result + 3
        end for
    end for
    dark = 0
    for each c in mods
        dark = dark + c
    end for
    total = size * size
    k = (Abs(dark * 20 - total * 10) + total - 1) \ total - 1
    return result + k * 10
end function

' How many finder-like patterns (dark 1:1:3:1:1 with four light on one side) the run history
' h0..h6 (newest first) ends with: 0, 1 or 2.
function qr_finderCount(h0 as integer, h1 as integer, h2 as integer, h3 as integer, h4 as integer, h5 as integer, h6 as integer) as integer
    n = h1
    if n <= 0 or h2 <> n or h3 <> n * 3 or h4 <> n or h5 <> n then return 0
    count = 0
    if h0 >= n * 4 and h6 >= n then count = count + 1
    if h6 >= n * 4 and h0 >= n then count = count + 1
    return count
end function

function qr_rows(q as object) as object
    rows = []
    size = q.size
    for y = 0 to size - 1
        row = ""
        for x = 0 to size - 1
            if q.m[y * size + x] = 1 then
                row = row + "1"
            else
                row = row + "0"
            end if
        end for
        rows.Push(row)
    end for
    return rows
end function
