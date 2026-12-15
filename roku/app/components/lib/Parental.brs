' Parental.brs (prefix par_, owner: settings): parental-control decisions every screen asks
' (design.md, Scope: PIN, lock groups/channels/titles, auto-lock adult groups, Hide or Ask mode).
' A port of crates/iptv-core/src/parental (adult detection, PIN lockout) and
' src/features/parental (wording, weak-PIN hint). Needs Util.brs, Model.brs and Store.brs.
'
' Where things live:
'   locks     Store "locks" list (st_isLocked / st_setLocked). Keys are item refs
'             ("sourceId|kind|id") or group keys from par_groupKey. Lock a group from a menu with
'             st_setLocked(par_groupKey(sourceId, kind, groupName), groupName, true).
'   hidden    Store "hidden" list (st_isHidden / st_setHidden), same keys. Hidden by the user, not
'             a parental lock: hidden items stay out of lists whatever the PIN.
'   settings  parentalEnabled, parentalMode ("hide" | "ask"), parentalPin (a salted hash, never
'             the PIN), autoLockAdult, parentalTries ({ f: wrong PINs in a row, u: lockout end }).
'   session   the unlock lasts until the channel exits (or par_lock). It lives in
'             m.global.parentalUnlocked so every component sees it.
'
' Controls are on when a PIN is set. With controls off nothing is locked, hidden by a lock or
' asked for, but the locks are kept for when a PIN is set again (as the desktop does).
'
'   par_isEnabled() -> boolean            controls on and a PIN set
'   par_mode() -> "hide" | "ask"
'   par_isAdultGroup(name) -> boolean     an adult group name (auto-lock), ported from the desktop
'   par_groupKey(sourceId, kind, groupName) -> string   the lock/hide key of a group
'   par_isLocked(ref, groupName) -> boolean   the item or its group is locked (or auto-locked);
'       false while controls are off. For an episode pass the series ref.
'   par_isHidden(ref, groupName) -> boolean   leave it out of lists: hidden by the user
'       (st_isHidden), or locked in Hide mode while the session is locked
'   par_needsPin(ref, groupName) -> boolean   locked in Ask mode and not unlocked this session:
'       ask with PinDialog (par_unlockPrompt) before playing or opening, then par_checkPin
'   par_isGroupLocked(sourceId, kind, groupName), par_groupNeedsPin(sourceId, kind, groupName)
'       the same two questions for a whole group (opening it in Ask mode)
'   par_checkPin(pin) -> boolean          true when it matches; also unlocks the session. A wrong
'       PIN counts towards the lockout: show par_pinErrorText() and ask again
'   par_verifyPin(pin) -> boolean         the same check without unlocking (Settings changes)
'   par_setPin(pin), par_clearPin()       stores the hash (controls on) / removes it (off)
'   par_isUnlocked() -> boolean           the PIN was entered this session
'   par_lock()                            ends the session unlock
'   par_retryAfter() -> integer           seconds left of a wrong-PIN lockout (0 = none)
'   par_pinErrorText() -> string          what to show after a failed check
'   par_unlockPrompt(name) -> { title, message }   wording for the PinDialog of a locked item
'   par_filterGroups(groups, sourceId, kind) -> [Group] without hidden groups
'   par_filterItems(items, sourceId, kind, groupName) -> [item] without hidden items
'   par_describeKey(key) -> { type: "group" | "item", sourceId, kind, name } (name: group only)

' ---- state -------------------------------------------------------------------------------------

function par_isEnabled() as boolean
    if not u_bool(st_getSetting("parentalEnabled")) then return false
    return u_str(st_getSetting("parentalPin")) <> ""
end function

function par_mode() as string
    if u_str(st_getSetting("parentalMode")) = "ask" then return "ask"
    return "hide"
end function

function par_autoLockAdult() as boolean
    v = st_getSetting("autoLockAdult")
    if v = invalid then return true
    return u_bool(v)
end function

function par_isUnlocked() as boolean
    if not par_isEnabled() then return false
    return par_session()
end function

sub par_lock()
    par_setSession(false)
end sub

' Hide mode is filtering right now: controls on, Hide mode, session locked.
function par_hideActive() as boolean
    return par_isEnabled() and par_mode() = "hide" and not par_session()
end function

' Ask mode is asking right now: controls on, Ask mode, session locked.
function par_askActive() as boolean
    return par_isEnabled() and par_mode() = "ask" and not par_session()
end function

' In a worker task whose store is pinned (st_pin) the unlock is read at most once a second: each
' m.global read there waits for the render thread.
function par_session() as boolean
    g = m.global
    if g = invalid then return u_bool(m.parSession)
    if m.parPinClock <> invalid and m.parPinClock.TotalMilliseconds() < 1000 then return m.parPinned
    on = false
    if g.hasField("parentalUnlocked") then on = u_bool(g.parentalUnlocked)
    if st_isPinned() then
        m.parPinClock = CreateObject("roTimespan")
        m.parPinned = on
    end if
    return on
end function

sub par_setSession(on as boolean)
    g = m.global
    if g = invalid then
        m.parSession = on
        return
    end if
    if not g.hasField("parentalUnlocked") then g.addField("parentalUnlocked", "boolean", true)
    g.parentalUnlocked = on
    m.parPinClock = invalid
end sub

' ---- adult groups ------------------------------------------------------------------------------

' Tokens that mark a group name as adult (crates/iptv-core/src/parental/mod.rs ADULT_TOKENS).
function par_adultTokens() as object
    return ["xxx", "adult", "adults", "18+", "+18", "porn", "erotic", "playboy", "hustler", "private"]
end function

' True when a group name marks adult content: one of par_adultTokens() as a whole token, any case.
' A token is a run of letters, digits and "+"; anything else separates tokens, so "[XXX]" and
' "|18+|" match while "Pornography" and "Adulting" don't. "Adult" followed by the token "Swim" is
' the Adult Swim brand and doesn't count.
function par_isAdultGroup(name as string) as boolean
    lower = LCase(name)
    ' Fast path: most names hold none of the tokens at all.
    maybe = false
    for each probe in ["xxx", "adult", "18", "porn", "erotic", "playboy", "hustler", "private"]
        if Instr(1, lower, probe) > 0 then
            maybe = true
            exit for
        end if
    end for
    if not maybe then return false
    tokens = par_tokens(lower)
    words = {}
    for each w in par_adultTokens()
        words[w] = true
    end for
    for i = 0 to tokens.Count() - 1
        t = tokens[i]
        if words.DoesExist(t) then
            isSwim = false
            if t = "adult" and i + 1 < tokens.Count() then isSwim = tokens[i + 1] = "swim"
            if not isSwim then return true
        end if
    end for
    return false
end function

' The tokens of a (lower-cased) name: runs of letters, digits and "+". Characters past ASCII count
' as letters, as Rust's is_alphanumeric does for the letters of other scripts.
function par_tokens(text as string) as object
    out = []
    cur = ""
    for i = 1 to Len(text)
        c = Mid(text, i, 1)
        a = Asc(c)
        if (a >= 48 and a <= 57) or (a >= 97 and a <= 122) or (a >= 65 and a <= 90) or a = 43 or a > 127 then
            cur = cur + c
        else if cur <> "" then
            out.Push(cur)
            cur = ""
        end if
    end for
    if cur <> "" then out.Push(cur)
    return out
end function

' ---- keys --------------------------------------------------------------------------------------

' "g:{sourceId}:{kind}:{groupName}". Episodes belong to series groups. A name over 64 characters
' is cut to 48 plus "~" and a checksum of the whole name, so a key stays short in the registry
' (up to 100 locks share it).
function par_groupKey(sourceId as string, kind as string, groupName as string) as string
    name = groupName
    if Len(name) > 64 then
        bytes = CreateObject("roByteArray")
        bytes.FromAsciiString(groupName)
        name = Left(groupName, 48) + "~" + par_hex8(bytes.GetCRC32())
    end if
    return "g:" + sourceId + ":" + par_groupKind(kind) + ":" + name
end function

function par_groupKind(kind as string) as string
    if kind = "episode" then return "series"
    return kind
end function

' What a lock or hidden key points at: { type: "group", sourceId, kind, name } for a group key,
' { type: "item", sourceId, kind, id, name: "" } for a ref, invalid for anything else.
function par_describeKey(key as string) as dynamic
    if u_startsWith(key, "g:") then
        rest = Mid(key, 3)
        a = Instr(1, rest, ":")
        if a <= 1 then return invalid
        b = Instr(a + 1, rest, ":")
        if b = 0 or b = a + 1 then return invalid
        return { type: "group", sourceId: Left(rest, a - 1), kind: Mid(rest, a + 1, b - a - 1), name: Mid(rest, b + 1) }
    end if
    p = mdl_parseRef(key)
    if p = invalid then return invalid
    return { type: "item", sourceId: p.sourceId, kind: p.kind, id: p.id, name: "" }
end function

' ---- decisions ---------------------------------------------------------------------------------

function par_isLocked(ref as string, groupName as string) as boolean
    if not par_isEnabled() then return false
    if st_isLocked(ref) then return true
    if groupName = "" then return false
    p = mdl_parseRef(ref)
    if p = invalid then return false
    return par_groupLockedRaw(p.sourceId, p.kind, groupName)
end function

function par_isGroupLocked(sourceId as string, kind as string, groupName as string) as boolean
    if not par_isEnabled() then return false
    return par_groupLockedRaw(sourceId, kind, groupName)
end function

' The group is locked by hand or, with auto-lock on, by its adult name. Ignores whether controls
' are on.
function par_groupLockedRaw(sourceId as string, kind as string, groupName as string) as boolean
    if st_isLocked(par_groupKey(sourceId, kind, groupName)) then return true
    return par_autoLockAdult() and par_isAdultGroup(groupName)
end function

' Without a catalog group, restore a saved title only when its group cannot be restricted.
function par_canRestore(sourceId as string, kind as string) as boolean
    if par_isEnabled() and not par_isUnlocked() then return false
    prefix = "g:" + sourceId + ":" + par_groupKind(kind) + ":"
    for each entry in st_list("hidden")
        if u_startsWith(u_str(entry.r), prefix) then return false
    end for
    return true
end function

function par_isHidden(ref as string, groupName as string) as boolean
    if st_isHidden(ref) then return true
    p = mdl_parseRef(ref)
    if groupName <> "" and p <> invalid then
        if st_isHidden(par_groupKey(p.sourceId, p.kind, groupName)) then return true
    end if
    if not par_hideActive() then return false
    return par_isLocked(ref, groupName)
end function

function par_needsPin(ref as string, groupName as string) as boolean
    if not par_askActive() then return false
    return par_isLocked(ref, groupName)
end function

function par_groupNeedsPin(sourceId as string, kind as string, groupName as string) as boolean
    if not par_askActive() then return false
    return par_groupLockedRaw(sourceId, kind, groupName)
end function

' Groups without the ones hidden by the user and, while Hide mode filters, the locked ones. The
' array passed in is returned as it is when nothing can be filtered; otherwise a new array.
function par_filterGroups(groups as object, sourceId as string, kind as string) as object
    hidden = par_keySet("hidden")
    hide = par_hideActive()
    if hidden.Count() = 0 and not hide then return groups
    locks = par_keySet("locks")
    adult = hide and par_autoLockAdult()
    out = []
    for each g in groups
        name = u_text(g.name)
        key = par_groupKey(sourceId, kind, name)
        keep = not hidden.DoesExist(key)
        if keep and hide then
            if locks.DoesExist(key) then
                keep = false
            else if adult and par_isAdultGroup(name) then
                keep = false
            end if
        end if
        if keep then out.Push(g)
    end for
    return out
end function

' Items of one group (groupName "" for a mixed list such as Favorites) without the hidden ones:
' none when the group itself is hidden, else each item whose ref is hidden or, in Hide mode, locked.
function par_filterItems(items as object, sourceId as string, kind as string, groupName as string) as object
    hidden = par_keySet("hidden")
    hide = par_hideActive()
    if hidden.Count() = 0 and not hide then return items
    locks = par_keySet("locks")
    if groupName <> "" then
        key = par_groupKey(sourceId, kind, groupName)
        if hidden.DoesExist(key) then return []
        if hide then
            if locks.DoesExist(key) then return []
            if par_autoLockAdult() and par_isAdultGroup(groupName) then return []
        end if
    end if
    if hidden.Count() = 0 and locks.Count() = 0 then return items
    out = []
    for each item in items
        ref = mdl_ref(sourceId, kind, u_text(item.id))
        keep = not hidden.DoesExist(ref)
        if keep and hide and locks.DoesExist(ref) then keep = false
        if keep then out.Push(item)
    end for
    return out
end function

' The lock state, read once, for deciding many rows (a channel list) without reading the Store
' again for each: par_lockedIn(snapshot, ref, groupName) answers as par_isLocked does.
function par_lockSnapshot() as object
    groups = {}
    groups.SetModeCaseSensitive()
    return { on: par_isEnabled(), locks: par_keySet("locks"), adult: par_autoLockAdult(), groups: groups }
end function

function par_lockedIn(snap as object, ref as string, groupName as string) as boolean
    if not snap.on then return false
    if snap.locks.DoesExist(ref) then return true
    if groupName = "" then return false
    p = mdl_parseRef(ref)
    if p = invalid then return false
    key = par_groupKey(p.sourceId, p.kind, groupName)
    v = snap.groups.Lookup(key)
    if type(v) <> "roBoolean" and type(v) <> "Boolean" then
        v = snap.locks.DoesExist(key) or (snap.adult and par_isAdultGroup(groupName))
        snap.groups[key] = v
    end if
    return v
end function

' The keys of a Store list as a case-sensitive set (refs differ by case: "Sports" and "SPORTS").
function par_keySet(section as string) as object
    out = {}
    out.SetModeCaseSensitive()
    for each e in st_list(section)
        out[u_str(e.r)] = true
    end for
    return out
end function

' ---- PIN ---------------------------------------------------------------------------------------

' Wrong PINs in a row before a pause, and the pause: 30 s doubling with each further wrong PIN,
' at most 300 s (store.rs LOCKOUT_AFTER, LOCKOUT_BASE_SECS, LOCKOUT_MAX_SECS).
function par_lockoutAfter() as integer
    return 5
end function

function par_lockoutSecs(failed as integer) as integer
    if failed < par_lockoutAfter() then return 0
    secs = 30
    for i = 1 to failed - par_lockoutAfter()
        secs = secs * 2
        if secs >= 300 then return 300
    end for
    return secs
end function

' 4 to 8 ASCII digits (the desktop's rule; the Roku pin pad asks for 4).
function par_isValidPin(pin as string) as boolean
    n = Len(pin)
    if n < 4 or n > 8 then return false
    for i = 1 to n
        a = Asc(Mid(pin, i, 1))
        if a < 48 or a > 57 then return false
    end for
    return true
end function

' One digit repeated (0000) or a straight run up or down (1234, 8765): a hint only.
function par_isWeakPin(pin as string) as boolean
    if not par_isValidPin(pin) then return false
    stepBy = Asc(Mid(pin, 2, 1)) - Asc(Mid(pin, 1, 1))
    if stepBy < -1 or stepBy > 1 then return false
    for i = 3 to Len(pin)
        if Asc(Mid(pin, i, 1)) - Asc(Mid(pin, i - 1, 1)) <> stepBy then return false
    end for
    return true
end function

sub par_setPin(pin as string)
    st_setSetting("parentalPin", par_hash(pin, u_randomChars(12)))
    st_setSetting("parentalEnabled", true)
    par_setTries(0, 0)
end sub

' Controls off: the PIN goes, the locks and options stay.
sub par_clearPin()
    st_setSetting("parentalPin", "")
    st_setSetting("parentalEnabled", false)
    par_setTries(0, 0)
    par_setSession(false)
end sub

function par_checkPin(pin as string) as boolean
    if not par_verifyPin(pin) then return false
    par_setSession(true)
    return true
end function

' Checks the PIN and records the outcome: a match clears the wrong-PIN count, a miss raises it
' and may start a pause. During a pause the PIN is not checked at all.
function par_verifyPin(pin as string) as boolean
    stored = u_str(st_getSetting("parentalPin"))
    if stored = "" then return false
    if par_retryAfter() > 0 then return false
    if par_isValidPin(pin) and par_matches(pin, stored) then
        tries = par_tries()
        if tries.f <> 0 or tries.u <> 0 then par_setTries(0, 0)
        return true
    end if
    failed = par_tries().f + 1
    secs = par_lockoutSecs(failed)
    until = 0
    if secs > 0 then until = u_nowSec() + secs
    par_setTries(failed, until)
    return false
end function

function par_retryAfter() as integer
    left = par_tries().u - u_nowSec()
    if left < 0 then return 0
    return left
end function

' Wrong PINs in a row so far.
function par_failedAttempts() as integer
    return par_tries().f
end function

function par_tries() as object
    v = st_getSetting("parentalTries")
    if type(v) <> "roAssociativeArray" then return { f: 0, u: 0 }
    return { f: u_num(v.f), u: u_num(v.u) }
end function

sub par_setTries(failed as integer, until as integer)
    if failed = 0 and until = 0 and st_getSetting("parentalTries") = invalid then return
    st_setSetting("parentalTries", { f: failed, u: until })
end sub

' "scheme$salt$hex". sha256 through roEVPDigest; "crc" (CRC-32 rounds through roByteArray) where
' roEVPDigest is missing, as in the test interpreter (tests set m.parNoDigest = true). A 4-digit
' PIN can't be kept from someone who reads the registry either way; the hash keeps it from being
' shown as it is.
function par_hash(pin as string, salt as string) as string
    if not u_bool(m.parNoDigest) then
        digest = CreateObject("roEVPDigest")
        if digest <> invalid then return "sha256$" + salt + "$" + par_sha256(digest, salt, pin)
    end if
    return "crc$" + salt + "$" + par_crc(salt, pin)
end function

function par_matches(pin as string, stored as string) as boolean
    parts = stored.Split("$")
    if parts.Count() <> 3 then return false
    scheme = parts[0]
    salt = parts[1]
    if scheme = "sha256" then
        if u_bool(m.parNoDigest) then return false
        digest = CreateObject("roEVPDigest")
        if digest = invalid then return false
        return par_sha256(digest, salt, pin) = parts[2]
    end if
    if scheme = "crc" then return par_crc(salt, pin) = parts[2]
    return false
end function

function par_sha256(digest as object, salt as string, pin as string) as string
    digest.Setup("sha256")
    bytes = CreateObject("roByteArray")
    bytes.FromAsciiString(salt + ":" + pin)
    return LCase(digest.Process(bytes))
end function

function par_crc(salt as string, pin as string) as string
    bytes = CreateObject("roByteArray")
    acc = salt + ":" + pin
    out = ""
    for i = 1 to 4
        bytes.FromAsciiString(i.ToStr() + acc + out)
        out = out + par_hex8(bytes.GetCRC32())
    end for
    return out
end function

' A 32-bit integer (negative ones too) as 8 lowercase hex digits.
function par_hex8(n as integer) as string
    out = ""
    for i = 0 to 3
        out = LCase(u_hexByte((n >> (8 * i)) and 255)) + out
    end for
    return out
end function

' ---- wording -----------------------------------------------------------------------------------

' What to show after a failed par_checkPin / par_verifyPin.
function par_pinErrorText() as string
    retry = par_retryAfter()
    if retry > 0 then return par_f("par.lockedOut", { time: u_positionText(retry) })
    left = par_lockoutAfter() - par_failedAttempts()
    if left = 1 then return par_t("par.wrongPinOne")
    if left > 1 then return par_f("par.wrongPinLeft", { count: left })
    return par_t("par.wrongPin")
end function

' Title and message lines for the PinDialog in front of a locked item ("" name: unnamed).
function par_unlockPrompt(name as string) as object
    lines = []
    if name <> "" then
        lines.Push(par_f("par.unlockNamedText", { title: name }))
    else
        lines.Push(par_t("par.unlockText"))
    end if
    lines.Push(par_t("par.unlockSession"))
    return { title: par_t("par.unlockTitle"), message: lines }
end function

function par_t(key as string) as string
    if m.parTable = invalid then m.parTable = par_table()
    v = m.parTable.Lookup(key)
    if not u_isString(v) then return key
    return v
end function

function par_f(key as string, values as object) as string
    out = par_t(key)
    for each k in values
        v = values[k]
        if u_isString(v) then
            s = v
        else
            s = u_text(v)
        end if
        out = out.Replace("{" + k + "}", s)
    end for
    return out
end function

' User-facing text of this file (English; src/i18n/en/parental.json wording).
function par_table() as object
    return {
        "par.wrongPin": "Wrong PIN. Try again.",
        "par.wrongPinOne": "Wrong PIN. 1 try left before a short wait.",
        "par.wrongPinLeft": "Wrong PIN. {count} tries left before a short wait.",
        "par.lockedOut": "Too many wrong PINs. Try again in {time}.",
        "par.unlockTitle": "Enter the parental PIN",
        "par.unlockText": "This is locked by parental controls.",
        "par.unlockNamedText": "{title} is locked by parental controls.",
        "par.unlockSession": "Locked content stays open until the app closes, or until you lock it again in Settings."
    }
end function
