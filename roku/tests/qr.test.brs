' @libs: Util.brs Qr.brs
' Tests for lib/Qr.brs against known encodings (tests/fixtures/qr.json, from
' scripts/make-qr-fixtures.py: Project Nayuki's qrcodegen, cross-checked with python-qrcode).

sub Main()
    t = newTest()
    fixtures = u_readJson("pkg:/tests/fixtures/qr.json")
    ok(t, "fixtures load", type(fixtures) = "roAssociativeArray")
    if type(fixtures) <> "roAssociativeArray" then
        finish(t)
        return
    end if

    for each c in fixtures.cases
        name = "v" + c.version.ToStr() + " mask " + c.mask.ToStr() + " len " + Len(c.text).ToStr()
        got = qr_encodeMask(c.text, c.mask)
        ok(t, name + " encodes", got <> invalid)
        if got <> invalid then
            eq(t, name + " version", got.version, c.version)
            eq(t, name + " size", got.size, c.version * 4 + 17)
            eq(t, name + " mask", got.mask, c.chosenMask)
            eq(t, name + " row count", got.rows.Count(), c.rows.Count())
            same = got.rows.Count() = c.rows.Count()
            firstBad = -1
            if same then
                for y = 0 to c.rows.Count() - 1
                    if got.rows[y] <> c.rows[y] then
                        same = false
                        firstBad = y
                        exit for
                    end if
                end for
            end if
            if not same and firstBad >= 0 then print "  first differing row "; firstBad
            ok(t, name + " matrix", same)
        end if
    end for

    ' qr_encode is qr_encodeMask with the mask chosen by penalty.
    first = fixtures.cases[0]
    auto = qr_encode(first.text)
    eq(t, "qr_encode matches", u_join(auto.rows, ","), u_join(first.rows, ","))

    ' Past version 10 (213 bytes at level M) there is no code.
    isInvalid(t, "too long", qr_encode(fixtures.tooLong))
    ok(t, "213 bytes fit", qr_encodeMask(Left(fixtures.tooLong, 213), 0) <> invalid)

    ' Structure every scanner relies on, for an address-like text.
    q = qr_encode("http://192.168.1.60:8888/123456")
    eq(t, "address is version 3", q.version, 3)
    eq(t, "finder top row", Left(q.rows[0], 7), "1111111")
    eq(t, "finder top-right", Right(q.rows[0], 7), "1111111")
    eq(t, "finder bottom-left", Left(q.rows[q.size - 1], 7), "1111111")
    eq(t, "timing row", Mid(q.rows[6], 9, 13), "1010101010101")
    eq(t, "dark module", Mid(q.rows[q.size - 8], 9, 1), "1")

    ' Reed-Solomon pieces.
    eqJson(t, "divisor degree 2", qr_rsDivisor(2), [3, 2])
    eq(t, "gf mul", qr_mul(2, 128), 29)
    eqJson(t, "alignment v7", qr_alignmentPositions(7), [6, 22, 38])
    eqJson(t, "alignment v10", qr_alignmentPositions(10), [6, 28, 50])
    eqJson(t, "alignment v1", qr_alignmentPositions(1), [])
    eq(t, "data codewords v10", qr_dataCodewords(10), 216)

    finish(t)
end sub
