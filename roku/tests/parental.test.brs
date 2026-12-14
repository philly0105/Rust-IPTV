' @libs: Util.brs Model.brs Store.brs Parental.brs
' Tests for lib/Parental.brs: adult detection (the desktop's cases), PIN hash and lockout, and the
' lock / hide / ask decisions, against a fake registry.

sub Main()
    t = newTest()
    m.stFakeRegistry = {}
    m.parNoDigest = true

    adultNames(t)
    keys(t)
    pins(t)
    decisionsOff(t)
    hideMode(t)
    askMode(t)
    filters(t)
    lockout(t)
    clearPin(t)

    finish(t)
end sub

' crates/iptv-core/src/parental/mod.rs adult_tokens_match_whole_tokens_only
sub adultNames(t as object)
    for each yes in ["XXX", "xxx movies", "Adult", "ADULTS ONLY", "adults", "18+", "Movies 18+", "+18 Channels", "[XXX] Hot", "|XXX| VOD", "VOD | ADULT", "(18+)", "Porn", "EROTIC", "Playboy TV", "HUSTLER HD", "Private", "US: Adult", "Adult Swim Adult", "Young Adult Fiction", "XXX-Rated"]
        ok(t, "adult: " + yes, par_isAdultGroup(yes))
    end for
    for each no in ["", "Adult Swim", "ADULT SWIM", "adult swim HD", "US | Adult Swim", "[Adult Swim]", "Adult-Swim", "Kids", "News", "Sussex", "Pornography", "Adulting", "XXXL Sports", "118+", "18", "Sky Sports+", "Privates"]
        ok(t, "not adult: " + no, not par_isAdultGroup(no))
    end for
    eqJson(t, "tokens", par_tokens("[xxx] hot|18+ éé"), ["xxx", "hot", "18+", "éé"])
end sub

sub keys(t as object)
    eq(t, "group key", par_groupKey("s1", "live", "News"), "g:s1:live:News")
    eq(t, "episode groups are series groups", par_groupKey("s1", "episode", "Drama"), "g:s1:series:Drama")
    longName = String(100, "n")
    longKey = par_groupKey("s1", "live", longName)
    ok(t, "long group key is short", Len(longKey) <= Len("g:s1:live:") + 48 + 9)
    eq(t, "long group key is stable", par_groupKey("s1", "live", longName), longKey)
    ok(t, "long names differ", par_groupKey("s1", "live", longName + "x") <> longKey)
    d = par_describeKey("g:s1:movie:Kids: Films")
    eq(t, "describe group type", d.type, "group")
    eq(t, "describe group source", d.sourceId, "s1")
    eq(t, "describe group kind", d.kind, "movie")
    eq(t, "describe group name keeps colons", d.name, "Kids: Films")
    d = par_describeKey("s1|live|42")
    eq(t, "describe item type", d.type, "item")
    eq(t, "describe item kind", d.kind, "live")
    eq(t, "describe item id", d.id, "42")
    isInvalid(t, "describe junk", par_describeKey("nope"))
    isInvalid(t, "describe bad group", par_describeKey("g:s1"))
end sub

sub pins(t as object)
    ok(t, "valid 4", par_isValidPin("0423"))
    ok(t, "valid 8", par_isValidPin("12345678"))
    ok(t, "too short", not par_isValidPin("123"))
    ok(t, "too long", not par_isValidPin("123456789"))
    ok(t, "digits only", not par_isValidPin("12a4"))
    ok(t, "weak repeat", par_isWeakPin("0000"))
    ok(t, "weak up", par_isWeakPin("1234"))
    ok(t, "weak down", par_isWeakPin("87654"))
    ok(t, "not weak", not par_isWeakPin("1243"))
    ok(t, "not weak step 2", not par_isWeakPin("1357"))
    eq(t, "hex8 positive", par_hex8(891568578), "352441c2")
    eq(t, "hex8 negative", par_hex8(-1), "ffffffff")

    h = par_hash("4821", "salt")
    ok(t, "hash scheme", u_startsWith(h, "crc$salt$"))
    ok(t, "hash hides the pin", Instr(1, h, "4821") = 0)
    eq(t, "hash is stable", par_hash("4821", "salt"), h)
    ok(t, "salt changes hash", par_hash("4821", "pepper") <> h)
    ok(t, "matches", par_matches("4821", h))
    ok(t, "wrong pin no match", not par_matches("4822", h))
    ok(t, "malformed no match", not par_matches("4821", "crc$salt"))
    ok(t, "sha256 needs digest", not par_matches("4821", "sha256$salt$00"))
end sub

sub decisionsOff(t as object)
    ok(t, "off at start", not par_isEnabled())
    eq(t, "default mode", par_mode(), "hide")
    ok(t, "auto adult default on", par_autoLockAdult())
    ok(t, "check without pin", not par_checkPin("1111"))
    ok(t, "lock kept", st_setLocked("s1|live|1", "Locked One", true))
    ok(t, "not locked while off", not par_isLocked("s1|live|1", ""))
    ok(t, "adult not locked while off", not par_isLocked("s1|live|2", "XXX"))
    ok(t, "not hidden while off", not par_isHidden("s1|live|1", ""))
    ok(t, "no pin asked while off", not par_needsPin("s1|live|1", ""))
    st_setHidden("s1|live|3", "Hidden Three", true)
    ok(t, "user hidden while off", par_isHidden("s1|live|3", ""))
    st_setHidden("s1|live|3", "Hidden Three", false)
    groups = [{ name: "News" }, { name: "XXX" }]
    ok(t, "groups untouched while off", par_filterGroups(groups, "s1", "live").Count() = 2)
end sub

sub hideMode(t as object)
    par_setPin("4821")
    ok(t, "on after set", par_isEnabled())
    ok(t, "pin stored hashed", Instr(1, u_str(st_getSetting("parentalPin")), "4821") = 0)
    ok(t, "pin in registry hashed", Instr(1, m.stFakeRegistry.settings, "4821") = 0)
    ok(t, "locked session", not par_isUnlocked())
    ok(t, "item locked", par_isLocked("s1|live|1", ""))
    ok(t, "other item open", not par_isLocked("s1|live|9", "News"))
    ok(t, "adult group auto-locked", par_isLocked("s1|live|2", "XXX"))
    ok(t, "group lock helper", par_isGroupLocked("s1", "live", "Adult"))
    st_setLocked(par_groupKey("s1", "live", "Kids"), "Kids", true)
    ok(t, "hand-locked group", par_isLocked("s1|live|5", "Kids"))
    ok(t, "group lock is per kind", not par_isLocked("s1|movie|5", "Kids"))
    ok(t, "group lock is per source", not par_isLocked("s2|live|5", "Kids"))
    snap = par_lockSnapshot()
    for each c in [["s1|live|1", ""], ["s1|live|9", "News"], ["s1|live|2", "XXX"], ["s1|live|5", "Kids"], ["s1|movie|5", "Kids"], ["s2|live|5", "Kids"]]
        eq(t, "snapshot agrees: " + c[0] + " " + c[1], par_lockedIn(snap, c[0], c[1]), par_isLocked(c[0], c[1]))
    end for
    ok(t, "hidden in hide mode", par_isHidden("s1|live|1", ""))
    ok(t, "adult hidden in hide mode", par_isHidden("s1|live|2", "XXX"))
    ok(t, "hide mode never asks", not par_needsPin("s1|live|1", ""))

    ' Auto-lock off: adult names are open, hand locks stay.
    st_setSetting("autoLockAdult", false)
    ok(t, "auto-lock off", not par_isLocked("s1|live|2", "XXX"))
    ok(t, "hand lock stays", par_isLocked("s1|live|1", ""))
    st_setSetting("autoLockAdult", true)

    ' The PIN opens everything for the session; par_lock ends it.
    ok(t, "verify keeps the session locked", par_verifyPin("4821") and not par_isUnlocked())
    ok(t, "check unlocks", par_checkPin("4821"))
    ok(t, "unlocked", par_isUnlocked())
    ok(t, "not hidden while unlocked", not par_isHidden("s1|live|1", ""))
    ok(t, "still locked while unlocked", par_isLocked("s1|live|1", ""))
    par_lock()
    ok(t, "locked again", not par_isUnlocked())
    ok(t, "hidden again", par_isHidden("s1|live|1", ""))
end sub

sub askMode(t as object)
    st_setSetting("parentalMode", "ask")
    eq(t, "ask mode", par_mode(), "ask")
    ok(t, "ask mode doesn't hide", not par_isHidden("s1|live|1", ""))
    ok(t, "ask mode asks", par_needsPin("s1|live|1", ""))
    ok(t, "asks for adult group items", par_needsPin("s1|live|2", "XXX"))
    ok(t, "asks for a locked group", par_groupNeedsPin("s1", "live", "Kids"))
    ok(t, "open group doesn't ask", not par_groupNeedsPin("s1", "live", "News"))
    ok(t, "open item doesn't ask", not par_needsPin("s1|live|9", "News"))
    ok(t, "wrong pin", not par_checkPin("0000"))
    ok(t, "still asks after a wrong pin", par_needsPin("s1|live|1", ""))
    ok(t, "right pin", par_checkPin("4821"))
    ok(t, "asked once per session", not par_needsPin("s1|live|1", ""))
    ok(t, "nor for another locked item", not par_needsPin("s1|live|2", "XXX"))
    par_lock()
    ok(t, "asks again after lock", par_needsPin("s1|live|1", ""))
    eq(t, "fails cleared by a right pin", par_failedAttempts(), 0)

    p = par_unlockPrompt("Late Show")
    eq(t, "prompt title", p.title, "Enter the parental PIN")
    eq(t, "prompt names it", p.message[0], "Late Show is locked by parental controls.")
    eq(t, "prompt unnamed", par_unlockPrompt("").message[0], "This is locked by parental controls.")
    st_setSetting("parentalMode", "hide")
end sub

sub filters(t as object)
    groups = [{ name: "News" }, { name: "XXX" }, { name: "Kids" }, { name: "Adult Swim" }]
    kept = par_filterGroups(groups, "s1", "live")
    eqJson(t, "hide mode drops locked and adult groups", kept, [{ name: "News" }, { name: "Adult Swim" }])
    eq(t, "input untouched", groups.Count(), 4)
    eq(t, "other kind keeps Kids", par_filterGroups(groups, "s1", "movie").Count(), 3)

    items = [{ id: "1", name: "Locked One" }, { id: "9", name: "Open" }, { id: 10, name: "Number id" }]
    eqJson(t, "drops locked items", par_filterItems(items, "s1", "live", "News"), [{ id: "9", name: "Open" }, { id: 10, name: "Number id" }])
    eq(t, "locked group gives nothing", par_filterItems(items, "s1", "live", "Kids").Count(), 0)
    eq(t, "adult group gives nothing", par_filterItems(items, "s1", "live", "XXX").Count(), 0)
    eq(t, "mixed list checks items only", par_filterItems(items, "s1", "live", "").Count(), 2)

    ' User-hidden keys apply whatever the mode or session, and are case-sensitive.
    st_setHidden(par_groupKey("s1", "live", "News"), "News", true)
    st_setHidden("s1|live|9", "Open", true)
    par_checkPin("4821")
    eqJson(t, "unlocked keeps locked, drops hidden", par_filterGroups(groups, "s1", "live"), [{ name: "XXX" }, { name: "Kids" }, { name: "Adult Swim" }])
    eq(t, "hidden group gives nothing", par_filterItems(items, "s1", "live", "News").Count(), 0)
    eq(t, "hidden item dropped when unlocked", par_filterItems(items, "s1", "live", "Sports").Count(), 2)
    eq(t, "case matters", par_filterGroups([{ name: "NEWS" }], "s1", "live").Count(), 1)
    par_lock()
    st_setHidden(par_groupKey("s1", "live", "News"), "News", false)
    st_setHidden("s1|live|9", "Open", false)

    ' Nothing to filter: the same array comes back.
    par_checkPin("4821")
    same = par_filterItems(items, "s1", "live", "News")
    same.Push({ id: "x" })
    eq(t, "fast path returns the input", items.Count(), 4)
    items.Pop()
    par_lock()
end sub

sub lockout(t as object)
    eq(t, "no pause below 5", par_lockoutSecs(4), 0)
    eq(t, "30 s at 5", par_lockoutSecs(5), 30)
    eq(t, "60 s at 6", par_lockoutSecs(6), 60)
    eq(t, "240 s at 8", par_lockoutSecs(8), 240)
    eq(t, "capped at 300", par_lockoutSecs(9), 300)
    eq(t, "capped far out", par_lockoutSecs(40), 300)

    ok(t, "wrong 1", not par_checkPin("1111"))
    eq(t, "four left", par_pinErrorText(), "Wrong PIN. 4 tries left before a short wait.")
    par_checkPin("1111")
    par_checkPin("1111")
    par_checkPin("1111")
    eq(t, "one left", par_pinErrorText(), "Wrong PIN. 1 try left before a short wait.")
    eq(t, "no pause yet", par_retryAfter(), 0)
    par_checkPin("1111")
    ok(t, "paused", par_retryAfter() > 25 and par_retryAfter() <= 30)
    ok(t, "pause message", u_startsWith(par_pinErrorText(), "Too many wrong PINs. Try again in 0:"))
    ok(t, "right pin refused while paused", not par_checkPin("4821"))
    ok(t, "still locked", not par_isUnlocked())
    eq(t, "refused try not counted", par_failedAttempts(), 5)

    ' The pause runs out.
    st_setSetting("parentalTries", { f: 5, u: u_nowSec() - 1 })
    eq(t, "pause over", par_retryAfter(), 0)
    ok(t, "right pin after the pause", par_checkPin("4821"))
    eq(t, "count cleared", par_failedAttempts(), 0)
    par_lock()
end sub

sub clearPin(t as object)
    par_checkPin("4821")
    par_clearPin()
    ok(t, "off after clear", not par_isEnabled())
    ok(t, "session ends", not par_isUnlocked())
    ok(t, "locks kept", st_isLocked("s1|live|1"))
    ok(t, "nothing locked while off", not par_isLocked("s1|live|1", ""))
    eq(t, "pin gone", st_getSetting("parentalPin"), "")
    ok(t, "old pin refused", not par_checkPin("4821"))
    par_setPin("2580")
    ok(t, "new pin", par_checkPin("2580"))
    ok(t, "locks apply again", par_isLocked("s1|live|1", ""))
end sub
