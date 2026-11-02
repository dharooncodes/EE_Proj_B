# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for role and membership changes (S4) —
#              who may promote, demote, remove or assign whom, joining
#              and leaving by code, and the join codes themselves.

from datetime import UTC, datetime
from itertools import cycle

import pytest

from app.domain.membership import (
    JOIN_CODE_ALPHABET,
    change_role,
    format_join_code,
    join,
    leave,
    new_join_code,
    normalize_join_code,
)
from app.domain.models import Actor, Org, RoleChange
from tests.domain.helpers import raises_domain

NOW = datetime(2026, 11, 3, 12, tzinfo=UTC)

INTERNAL = Org("org-internal", "internal")
UNI = Org("org-uni", "university")
OTHER_UNI = Org("org-other", "university")


# A user with this role in org (None = no org)
def user(name, role, org=UNI):
    return Actor(id=name, role=role, organization_id=org.id if org else None)


ADMIN = user("admin", "admin", INTERNAL)
ORG_ADMIN = user("org-admin", "org_admin")
AUTHOR = user("author", "author")
PLAYER = user("player", "player")
OUTSIDER = user("outsider", "player", None)

# --- change_role: allowed ---


# Moves an org admin may make inside their own org, and the reason
@pytest.mark.parametrize(
    ("target", "to_role", "to_org", "reason"),
    [
        (PLAYER, "author", UNI, "promote"),
        (AUTHOR, "player", UNI, "demote"),
        (PLAYER, "player", None, "remove"),
        (AUTHOR, "player", None, "remove"),
    ],
    ids=["promote", "demote", "remove-player", "remove-author"],
)
def test_org_admin_manages_own_members(target, to_role, to_org, reason):
    change = change_role(ORG_ADMIN, target, to_role, to_org, NOW)
    assert change == RoleChange(
        user_id=target.id,
        changed_by=ORG_ADMIN.id,
        from_role=target.role,
        to_role=to_role,
        from_org_id=UNI.id,
        to_org_id=to_org.id if to_org else None,
        reason=reason,
        changed_at=NOW,
    )


# Internal admins may place anyone anywhere valid
@pytest.mark.parametrize(
    ("target", "to_role", "to_org", "reason"),
    [
        (PLAYER, "org_admin", UNI, "promote"),
        (ORG_ADMIN, "author", UNI, "demote"),
        (OUTSIDER, "org_admin", UNI, "assign"),
        (AUTHOR, "author", OTHER_UNI, "assign"),
        (AUTHOR, "author", INTERNAL, "assign"),
        (OUTSIDER, "admin", INTERNAL, "assign"),
        (ORG_ADMIN, "player", None, "remove"),
    ],
    ids=[
        "make-org-admin",
        "demote-org-admin",
        "outsider-to-org-admin",
        "move-author",
        "author-to-internal",
        "make-admin",
        "remove-org-admin",
    ],
)
def test_admin_places_anyone(target, to_role, to_org, reason):
    change = change_role(ADMIN, target, to_role, to_org, NOW)
    assert (change.to_role, change.reason) == (to_role, reason)


# Asking for what is already true changes nothing and logs nothing
def test_no_change_returns_none():
    assert change_role(ORG_ADMIN, AUTHOR, "author", UNI, NOW) is None
    assert change_role(ADMIN, OUTSIDER, "player", None, NOW) is None


# --- change_role: refused ---


# What org admins, authors and players may not do
@pytest.mark.parametrize(
    ("actor", "target", "to_role", "to_org"),
    [
        (ORG_ADMIN, ORG_ADMIN, "author", UNI),  # themselves
        (ADMIN, ADMIN, "author", INTERNAL),  # admins too
        (ORG_ADMIN, PLAYER, "org_admin", UNI),  # above their grants
        (
            ORG_ADMIN,
            user("other-admin", "org_admin"),
            "author",
            UNI,
        ),  # a fellow org admin
        (ORG_ADMIN, user("x", "player", OTHER_UNI), "author", OTHER_UNI),
        (ORG_ADMIN, OUTSIDER, "player", UNI),  # recruiting outsiders
        (ORG_ADMIN, PLAYER, "author", OTHER_UNI),  # moving to another org
        (AUTHOR, PLAYER, "author", UNI),
        (PLAYER, OUTSIDER, "player", UNI),
    ],
    ids=[
        "self",
        "admin-self",
        "grant-org-admin",
        "fellow-org-admin",
        "other-org",
        "recruit",
        "move-out",
        "author",
        "player",
    ],
)
def test_forbidden_changes(actor, target, to_role, to_org):
    with raises_domain("FORBIDDEN"):
        change_role(actor, target, to_role, to_org, NOW)


# The refusal reads naturally for either org type
def test_invalid_placement_message():
    with raises_domain("INVALID_ROLE") as caught:
        change_role(ADMIN, AUTHOR, "player", INTERNAL, NOW)
    assert caught.value.message == "A player can't belong to an internal org"
    with raises_domain("INVALID_ROLE") as caught:
        change_role(ADMIN, AUTHOR, "admin", UNI, NOW)
    assert caught.value.message == "An admin can't belong to a university"


# Roles must fit the org they are in, whoever asks
@pytest.mark.parametrize(
    ("to_role", "to_org"),
    [
        ("author", None),  # staff need an org
        ("admin", UNI),  # admins are internal
        ("org_admin", INTERNAL),  # org admins are university staff
        ("player", INTERNAL),  # players join universities
        ("superuser", UNI),  # not a role
    ],
    ids=[
        "staff-no-org",
        "admin-uni",
        "org-admin-internal",
        "player-internal",
        "unknown",
    ],
)
def test_invalid_placements(to_role, to_org):
    with raises_domain("INVALID_ROLE"):
        change_role(ADMIN, AUTHOR, to_role, to_org, NOW)


# --- join / leave ---


# A player with no org joins a university
def test_join():
    change = join(OUTSIDER, UNI, NOW)
    assert (change.reason, change.from_org_id, change.to_org_id) == (
        "join",
        None,
        UNI.id,
    )
    assert change.changed_by == OUTSIDER.id


# Joining needs a player, no current org and a university
@pytest.mark.parametrize(
    ("who", "org", "code"),
    [
        (AUTHOR, OTHER_UNI, "FORBIDDEN"),
        (PLAYER, OTHER_UNI, "ALREADY_IN_ORG"),
        (PLAYER, UNI, "ALREADY_IN_ORG"),
        (OUTSIDER, INTERNAL, "INVALID_ROLE"),
    ],
    ids=["staff", "in-another", "in-same", "internal"],
)
def test_join_refused(who, org, code):
    with raises_domain(code):
        join(who, org, NOW)


# A player leaves their org
def test_leave():
    change = leave(PLAYER, NOW)
    assert (change.reason, change.from_org_id, change.to_org_id) == (
        "leave",
        UNI.id,
        None,
    )


# Only players in an org can leave one
@pytest.mark.parametrize(
    ("who", "code"),
    [(AUTHOR, "FORBIDDEN"), (OUTSIDER, "NOT_IN_ORG")],
    ids=["staff", "no-org"],
)
def test_leave_refused(who, code):
    with raises_domain(code):
        leave(who, NOW)


# --- Join codes ---


# The alphabet leaves out characters that are easy to misread
def test_alphabet_is_unambiguous():
    assert len(JOIN_CODE_ALPHABET) == 31
    assert not set("01ILO") & set(JOIN_CODE_ALPHABET)


# New codes are 8 characters from the alphabet
def test_new_join_code():
    code = new_join_code()
    assert len(code) == 8
    assert set(code) <= set(JOIN_CODE_ALPHABET)
    picks = cycle("AB")
    assert new_join_code(lambda _alphabet: next(picks)) == "ABABABAB"


# Codes are shown with a dash in the middle
def test_format_join_code():
    assert format_join_code("NRTHFD26") == "NRTH-FD26"


# What players type is tidied up; impossible codes become None
@pytest.mark.parametrize(
    ("typed", "expected"),
    [
        ("NRTH-FD26", "NRTHFD26"),
        ("nrth fd26", "NRTHFD26"),
        ("  nrthfd26 ", "NRTHFD26"),
        ("NRTH-FD2", None),  # too short
        ("NRTH-FD266", None),  # too long
        ("NRTH-FD20", None),  # 0 is never used
        ("NRTH_FD26", None),  # odd character
        ("", None),
    ],
)
def test_normalize_join_code(typed, expected):
    assert normalize_join_code(typed) == expected
