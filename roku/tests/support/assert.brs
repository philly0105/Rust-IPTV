' Assertions for tests/*.test.brs, loaded before every test by scripts/run-tests.mjs. A test's Main
' makes `t = newTest()`, calls the checks below, and ends with `finish(t)`. Each failure prints a
' "FAIL" line; finish prints "ALL PASSED" only when none failed.

function newTest() as object
    ' Libs check this where the interpreter lacks a device API (Util.brs u_fs).
    GetGlobalAA().uTest = true
    return { passed: 0, failed: 0 }
end function

sub eq(t as object, name as string, actual as dynamic, expected as dynamic)
    if sameValue(actual, expected) then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name; ": got ["; show(actual); "] want ["; show(expected); "]"
    end if
end sub

' Compares two values through FormatJson, so arrays and associative arrays compare by content
' (keys in the order FormatJson writes them, so build `expected` in the same key order).
sub eqJson(t as object, name as string, actual as dynamic, expected as dynamic)
    a = jsonOf(actual)
    b = jsonOf(expected)
    if a = b then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name; ": got "; a; " want "; b
    end if
end sub

sub ok(t as object, name as string, cond as dynamic)
    if cond = true then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name
    end if
end sub

sub isInvalid(t as object, name as string, actual as dynamic)
    if actual = invalid then
        t.passed = t.passed + 1
    else
        t.failed = t.failed + 1
        print "FAIL "; name; ": got ["; show(actual); "], want invalid"
    end if
end sub

sub finish(t as object)
    print "PASSED "; t.passed.ToStr(); " checks"
    if t.failed = 0 then
        print "ALL PASSED"
    else
        print "FAIL "; t.failed.ToStr(); " checks failed"
    end if
end sub

function sameValue(a as dynamic, b as dynamic) as boolean
    if a = invalid or b = invalid then return a = invalid and b = invalid
    if isString(a) and isString(b) then return a = b
    if isNumber(a) and isNumber(b) then return a = b
    if isBool(a) and isBool(b) then return a = b
    return jsonOf(a) = jsonOf(b)
end function

function jsonOf(v as dynamic) as string
    if v = invalid then return "null"
    t = type(v)
    if t = "roArray" or t = "roAssociativeArray" then return FormatJson(v)
    return show(v)
end function

function show(v as dynamic) as string
    if v = invalid then return "invalid"
    if isString(v) then return v
    if isNumber(v) then return v.ToStr()
    if isBool(v) then
        if v then return "true"
        return "false"
    end if
    t = type(v)
    if t = "roArray" or t = "roAssociativeArray" then return FormatJson(v)
    return t
end function

function isString(v as dynamic) as boolean
    t = type(v)
    return t = "String" or t = "roString"
end function

function isNumber(v as dynamic) as boolean
    t = type(v)
    return t = "Integer" or t = "roInt" or t = "roInteger" or t = "LongInteger" or t = "roLongInteger" or t = "Float" or t = "roFloat" or t = "Double" or t = "roDouble"
end function

function isBool(v as dynamic) as boolean
    t = type(v)
    return t = "Boolean" or t = "roBoolean"
end function
