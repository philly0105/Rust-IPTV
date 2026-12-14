' Parental.brs (prefix par_, owner: settings): parental-control decisions every screen asks
' (design.md, Scope: PIN, lock groups/channels/titles, auto-lock adult groups, Hide or Ask mode).
' Locks and hidden keys live in Store.brs (st_isLocked, st_setLocked, st_isHidden, st_setHidden);
' settings parentalEnabled, parentalMode ("hide" | "ask"), parentalPin (a hash, never the PIN),
' autoLockAdult. Needs Util.brs and Store.brs.
'
' STUB from the foundation commit: the signatures below are final; the bodies allow everything
' until the settings work lands.
'
'   par_isEnabled() -> boolean            controls on and a PIN set
'   par_mode() -> "hide" | "ask"
'   par_isAdultGroup(name) -> boolean     an adult group name (auto-lock), ported from the desktop
'   par_groupKey(sourceId, kind, groupName) -> string   the lock/hide key of a group
'   par_isLocked(ref, groupName) -> boolean   the item or its group is locked (or auto-locked)
'   par_isHidden(ref, groupName) -> boolean   leave it out of lists: locked in Hide mode, or
'       hidden by the user (st_isHidden), unless unlocked this session
'   par_needsPin(ref, groupName) -> boolean   locked in Ask mode and not unlocked this session:
'       ask with PinDialog before playing or opening
'   par_checkPin(pin) -> boolean          true when it matches; also unlocks the session
'   par_setPin(pin)                       stores the hash
'   par_isUnlocked() -> boolean           the PIN was entered this session
'   par_lock()                            ends the session unlock
'   par_filterGroups(groups, sourceId, kind) -> [Group] without hidden groups
'   par_filterItems(items, sourceId, kind, groupName) -> [item] without hidden items

function par_isEnabled() as boolean
    return false
end function

function par_mode() as string
    return "hide"
end function

function par_isAdultGroup(name as string) as boolean
    return false
end function

function par_groupKey(sourceId as string, kind as string, groupName as string) as string
    return "g:" + sourceId + ":" + kind + ":" + groupName
end function

function par_isLocked(ref as string, groupName as string) as boolean
    return false
end function

function par_isHidden(ref as string, groupName as string) as boolean
    return false
end function

function par_needsPin(ref as string, groupName as string) as boolean
    return false
end function

function par_checkPin(pin as string) as boolean
    return false
end function

sub par_setPin(pin as string)
end sub

function par_isUnlocked() as boolean
    return false
end function

sub par_lock()
end sub

function par_filterGroups(groups as object, sourceId as string, kind as string) as object
    return groups
end function

function par_filterItems(items as object, sourceId as string, kind as string, groupName as string) as object
    return items
end function
