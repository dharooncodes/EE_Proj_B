# Author:      Wajid Ali Saleem Chaudhry
# Description: Who may change a user's role or organisation (S4),
#              players joining and leaving with a join code, and the
#              codes themselves. Each change returns its audit row.

import secrets
from collections.abc import Callable, Sequence
from datetime import datetime
from types import MappingProxyType

from app.domain.errors import DomainError
from app.domain.models import Actor, Org, RoleChange

# Roles from least to most trusted; moving up is a promotion
RANK = MappingProxyType({"player": 0, "author": 1, "org_admin": 2, "admin": 3})

# Which org types each role may belong to. Internal admins run the
# platform; universities have members, authors and their own admins.
ROLE_ORG_TYPES = MappingProxyType(
    {
        "admin": ("internal",),
        "org_admin": ("university",),
        "author": ("internal", "university"),
        "player": ("university",),
    }
)

# Roles and org types as they read in a sentence
ROLE_NOUNS = MappingProxyType(
    {
        "admin": "An admin",
        "org_admin": "An org admin",
        "author": "An author",
        "player": "A player",
    }
)
ORG_NOUNS = MappingProxyType(
    {"internal": "an internal org", "university": "a university"}
)

# Roles that must use two-step sign-in, because they can see other
# people's data (M4, H20)
MFA_REQUIRED_ROLES = frozenset({"admin", "org_admin"})

# What an org admin may hand out inside their own org
ORG_ADMIN_GRANTS = ("player", "author")

# Join codes: 8 characters, no 0/O or 1/I/L so they survive being read
# aloud. 31 characters -> about 8.5e11 codes.
JOIN_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
JOIN_CODE_LENGTH = 8

# --- Role changes ---


# Raise unless role may sit in org (staff need one; players may not)
def _assert_valid_placement(role: str, org: Org | None) -> None:
    if role not in RANK:
        raise DomainError("INVALID_ROLE", f"Unknown role {role}")
    if org is None:
        if role != "player":
            raise DomainError("INVALID_ROLE", "Staff need an organisation")
        return
    if org.type not in ROLE_ORG_TYPES[role]:
        raise DomainError(
            "INVALID_ROLE",
            f"{ROLE_NOUNS[role]} can't belong to {ORG_NOUNS[org.type]}",
        )


# Raise unless actor may move target to to_role in to_org
def _assert_may_change(
    actor: Actor, target: Actor, to_role: str, to_org: Org | None
) -> None:
    if actor.id == target.id:
        raise DomainError("FORBIDDEN", "You can't change your own role")
    if actor.role == "admin":
        return
    if actor.role != "org_admin":
        raise DomainError("FORBIDDEN", "Only admins manage members")
    own_org = actor.organization_id
    if target.organization_id != own_org:
        raise DomainError("FORBIDDEN", "Member of another organisation")
    if target.role not in ORG_ADMIN_GRANTS or to_role not in ORG_ADMIN_GRANTS:
        raise DomainError("FORBIDDEN", "Only an admin can change this role")
    # Removing a member is the one move out of the org allowed
    removing = to_org is None and to_role == "player"
    if not removing and (to_org is None or to_org.id != own_org):
        raise DomainError("FORBIDDEN", "Members stay in your organisation")


# Audit reason: org moves are assign/remove, else up or down the ranks
def _reason(target: Actor, to_role: str, to_org: Org | None) -> str:
    to_org_id = to_org.id if to_org else None
    if to_org_id != target.organization_id:
        return "remove" if to_org_id is None else "assign"
    return "promote" if RANK[to_role] > RANK[target.role] else "demote"


# Move target to to_role in to_org on actor's say-so. Returns the audit
# row, or None when nothing would change; raises FORBIDDEN or
# INVALID_ROLE when the move isn't allowed.
def change_role(
    actor: Actor,
    target: Actor,
    to_role: str,
    to_org: Org | None,
    now: datetime,
) -> RoleChange | None:
    to_org_id = to_org.id if to_org else None
    if to_role == target.role and to_org_id == target.organization_id:
        return None
    _assert_valid_placement(to_role, to_org)
    _assert_may_change(actor, target, to_role, to_org)
    return RoleChange(
        user_id=target.id,
        changed_by=actor.id,
        from_role=target.role,
        to_role=to_role,
        from_org_id=target.organization_id,
        to_org_id=to_org_id,
        reason=_reason(target, to_role, to_org),
        changed_at=now,
    )


# --- Joining and leaving ---


# A player joins org with its code. Staff move orgs only through an
# admin; a player already in an org must leave it first.
def join(user: Actor, org: Org, now: datetime) -> RoleChange:
    if user.role != "player":
        raise DomainError("FORBIDDEN", "Staff change org through an admin")
    if user.organization_id is not None:
        raise DomainError("ALREADY_IN_ORG", "Leave your current org first")
    _assert_valid_placement("player", org)
    return RoleChange(
        user_id=user.id,
        changed_by=user.id,
        from_role="player",
        to_role="player",
        from_org_id=None,
        to_org_id=org.id,
        reason="join",
        changed_at=now,
    )


# A player leaves their org and goes back to the public library only
def leave(user: Actor, now: datetime) -> RoleChange:
    if user.role != "player":
        raise DomainError("FORBIDDEN", "Staff change org through an admin")
    if user.organization_id is None:
        raise DomainError("NOT_IN_ORG", "You aren't in an organisation")
    return RoleChange(
        user_id=user.id,
        changed_by=user.id,
        from_role="player",
        to_role="player",
        from_org_id=user.organization_id,
        to_org_id=None,
        reason="leave",
        changed_at=now,
    )


# --- Join codes ---


# A fresh random code as stored (no dash); choose is injectable so
# tests can make it predictable
def new_join_code(
    choose: Callable[[Sequence[str]], str] = secrets.choice,
) -> str:
    return "".join(choose(JOIN_CODE_ALPHABET) for _ in range(JOIN_CODE_LENGTH))


# A stored code as players see it: NRTHFD26 -> NRTH-FD26
def format_join_code(code: str) -> str:
    half = JOIN_CODE_LENGTH // 2
    return f"{code[:half]}-{code[half:]}"


# What a player typed, as stored ("nrth fd26" -> "NRTHFD26"), or None
# if it can't be a code at all (so no lookup is needed)
def normalize_join_code(text: str) -> str | None:
    code = "".join(text.split()).replace("-", "").upper()
    if len(code) != JOIN_CODE_LENGTH:
        return None
    if any(char not in JOIN_CODE_ALPHABET for char in code):
        return None
    return code
