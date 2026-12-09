# Author:      Wajid Ali Saleem Chaudhry
# Description: Admin reset of two-step sign-in (M4) and the rule that
#              only an enrolled account can become an admin, against
#              the local Supabase stack.

import time
import uuid

import pytest
from fastapi.testclient import TestClient

from app.db.pool import create_pool
from app.main import create_app
from tests.helpers import TestIssuer
from tests_db.helpers import API_URL, email_for, error_code
from tests_db.test_mfa import (
    INTERNAL_ORG_ID,
    NORTHFIELD_ID,
    account,
    factor,
    get,
    headers,
)

RESET_SQL = "select app_private.reset_mfa(%s, %s)"

# --- Setup ---


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return TestIssuer()


# The real app over the least-privilege pool
@pytest.fixture(scope="module")
def client(issuer):
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client
    pool.close()


# An enrolled internal admin
def enrolled_admin(committed) -> str:
    admin = account(committed, "admin")
    factor(committed.conn, admin)
    return admin


# An aal2 header whose password was typed `age` seconds ago
def typed(issuer, user_id: str, age: int = 0):
    stamp = int(time.time()) - age
    claims = {
        "email": email_for(user_id),
        "aal": "aal2",
        "amr": [{"method": "password", "timestamp": stamp}],
    }
    return issuer.auth(user_id, claims=claims)


# POST the reset of target as the owner of these headers
def reset(client, auth, target: str):
    return client.post(f"/admin/users/{target}/mfa-reset", headers=auth)


# Status and error code of a refused reply
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# Give user_id a live sign-in session with one refresh token
def session(conn, user_id: str) -> str:
    session_id = str(uuid.uuid4())
    conn.execute(
        "insert into auth.sessions (id, user_id, created_at, updated_at)"
        " values (%s, %s, now(), now())",
        [session_id, user_id],
    )
    conn.execute(
        "insert into auth.refresh_tokens (token, user_id, session_id,"
        " revoked, created_at, updated_at)"
        " values (%s, %s, %s, false, now(), now())",
        [session_id, user_id, session_id],
    )
    return session_id


# How many rows of table match one column
def count(conn, table: str, column: str, value: str) -> int:
    return conn.execute(
        f"select count(*)::int as n from {table} where {column} = %s",
        [value],
    ).fetchone()["n"]


# The mfa.reset audit rows about target
def audit_rows(conn, target: str):
    return conn.execute(
        "select actor_id::text as actor, target_type,"
        " organization_id::text as org, summary from audit_events"
        " where action = 'mfa.reset' and target_id = %s",
        [target],
    ).fetchall()


# --- The reset ---


# Factors and sessions go, one audit row is written, and the person
# signs in with the password alone again
def test_reset_removes_factors_and_sessions(client, issuer, committed):
    admin = enrolled_admin(committed)
    player = account(committed)
    other = account(committed)
    conn = committed.conn
    for status in ("verified", "unverified"):
        factor(conn, player, status)
    factor(conn, other)
    ended = session(conn, player)
    session(conn, other)
    assert get(client, headers(issuer, player)) == (403, "MFA_REQUIRED")

    res = reset(client, typed(issuer, admin), player)

    assert res.status_code == 200
    assert res.json() == {"factors": 1, "sessions": 1}
    assert count(conn, "auth.mfa_factors", "user_id", player) == 0
    assert count(conn, "auth.sessions", "user_id", player) == 0
    assert count(conn, "auth.refresh_tokens", "session_id", ended) == 0
    # Nobody else is touched
    assert count(conn, "auth.mfa_factors", "user_id", other) == 1
    assert count(conn, "auth.sessions", "user_id", other) == 1
    assert audit_rows(conn, player) == [
        {
            "actor": admin,
            "target_type": "user",
            "org": None,
            "summary": {"factors": 1, "sessions": 1},
        }
    ]
    assert get(client, headers(issuer, player)) == (200, None)


# A reset admin must set up again before the API serves them
def test_reset_admin_must_set_up_again(client, issuer, committed):
    admin = enrolled_admin(committed)
    colleague = enrolled_admin(committed)
    assert reset(client, typed(issuer, admin), colleague).status_code == 200
    assert audit_rows(committed.conn, colleague)[0]["org"] == INTERNAL_ORG_ID
    reply = get(client, headers(issuer, colleague))
    assert reply == (403, "MFA_SETUP_REQUIRED")


# The token they already hold says aal2, but an admin with no
# authenticator is refused whatever it says
def test_reset_admin_loses_access_at_once(client, issuer, committed):
    admin = enrolled_admin(committed)
    colleague = enrolled_admin(committed)
    held = headers(issuer, colleague, "aal2")
    assert get(client, held, "/admin/users") == (200, None)
    assert reset(client, typed(issuer, admin), colleague).status_code == 200
    reply = get(client, held, "/admin/users")
    assert reply == (403, "MFA_SETUP_REQUIRED")


# A reset org admin must set up again too
def test_reset_org_admin_must_set_up_again(client, issuer, committed):
    admin = enrolled_admin(committed)
    boss = account(committed, "org_admin")
    factor(committed.conn, boss)
    held = headers(issuer, boss, "aal2")
    assert get(client, held, "/org") == (200, None)
    assert reset(client, typed(issuer, admin), boss).status_code == 200
    assert get(client, held, "/org") == (403, "MFA_SETUP_REQUIRED")


# A password typed over 10 minutes ago is not enough
def test_reset_needs_a_recent_password(client, issuer, committed):
    admin = enrolled_admin(committed)
    player = account(committed)
    factor(committed.conn, player)
    res = reset(client, typed(issuer, admin, age=601), player)
    assert error_of(res) == (403, "REAUTH_REQUIRED")
    assert count(committed.conn, "auth.mfa_factors", "user_id", player) == 1
    assert audit_rows(committed.conn, player) == []


# Only internal admins may reset
@pytest.mark.parametrize("role", ["player", "author", "org_admin"])
def test_only_internal_admins_reset(client, issuer, committed, role):
    org_id = None if role == "player" else INTERNAL_ORG_ID
    caller = committed.account(str(uuid.uuid4()), role=role, org_id=org_id)
    target = account(committed)
    factor(committed.conn, target)
    # So the role check answers, not the second step
    if role == "org_admin":
        factor(committed.conn, caller)
    res = reset(client, typed(issuer, caller), target)
    assert error_of(res) == (403, "FORBIDDEN")
    assert count(committed.conn, "auth.mfa_factors", "user_id", target) == 1


# Resetting yourself would drop your own second step
def test_cannot_reset_yourself(client, issuer, committed):
    admin = enrolled_admin(committed)
    res = reset(client, typed(issuer, admin), admin)
    assert error_of(res) == (409, "CANT_RESET_SELF")
    assert count(committed.conn, "auth.mfa_factors", "user_id", admin) == 1


# Unknown and malformed ids are not found
@pytest.mark.parametrize("target", [str(uuid.uuid4()), "not-a-uuid"])
def test_reset_unknown_user(client, issuer, committed, target):
    admin = enrolled_admin(committed)
    res = reset(client, typed(issuer, admin), target)
    assert error_of(res) == (404, "NOT_FOUND")


# Nothing to reset: sessions stay and no audit row is written
def test_reset_without_a_verified_factor(client, issuer, committed):
    admin = enrolled_admin(committed)
    player = account(committed)
    factor(committed.conn, player, "unverified")
    session(committed.conn, player)
    res = reset(client, typed(issuer, admin), player)
    assert error_of(res) == (409, "MFA_NOT_SET_UP")
    assert count(committed.conn, "auth.sessions", "user_id", player) == 1
    assert audit_rows(committed.conn, player) == []


# --- Database guards ---


# The function checks the actor itself, whatever the API says
def test_function_refuses_a_non_admin_actor(committed):
    player = account(committed)
    other = account(committed)
    factor(committed.conn, other)
    code = error_code(committed.conn, RESET_SQL, [other, player])
    assert code == "DU004"


# Supabase's own roles can't call it
@pytest.mark.parametrize("role", ["anon", "authenticated", "service_role"])
def test_function_is_for_the_api_only(admin, role):
    allowed = admin.execute(
        "select has_function_privilege(%s,"
        " 'app_private.reset_mfa(uuid, uuid)', 'execute') as ok",
        [role],
    ).fetchone()["ok"]
    assert allowed is False


# --- Reported state ---


# /me and the admin's user list say who has two-step sign-in set up
def test_enrolment_is_reported(client, issuer, committed):
    admin = enrolled_admin(committed)
    player = account(committed)
    auth = headers(issuer, admin, "aal2")
    me = client.get("/me", headers=headers(issuer, player)).json()
    assert me["mfaEnrolled"] is False
    assert client.get("/me", headers=auth).json()["mfaEnrolled"] is True

    for user_id, enrolled in ((player, False), (admin, True)):
        page = client.get(
            "/admin/users", params={"q": email_for(user_id)}, headers=auth
        ).json()
        assert [u["mfaEnrolled"] for u in page["users"]] == [enrolled]


# --- Becoming an admin or org admin ---

STAFF_ORGS = {"admin": INTERNAL_ORG_ID, "org_admin": NORTHFIELD_ID}


# Ask to place target in this role, in the org that role belongs to
def promote(client, auth, target: str, role: str = "admin"):
    body = {"role": role, "organizationId": STAFF_ORGS[role]}
    return client.patch(f"/admin/users/{target}", json=body, headers=auth)


# The role of user_id as stored
def role_of(conn, user_id: str) -> str:
    return conn.execute(
        "select role from users where id = %s", [user_id]
    ).fetchone()["role"]


# Without a verified factor the promotion is refused and nothing moves
@pytest.mark.parametrize("role", ["admin", "org_admin"])
@pytest.mark.parametrize("status", [None, "unverified"])
def test_promotion_needs_two_step(client, issuer, committed, status, role):
    admin = enrolled_admin(committed)
    player = account(committed)
    if status:
        factor(committed.conn, player, status)
    res = promote(client, headers(issuer, admin, "aal2"), player, role)
    assert error_of(res) == (409, "MFA_SETUP_FIRST")
    assert role_of(committed.conn, player) == "player"


# With one, it goes through; demoting never asks
@pytest.mark.parametrize("role", ["admin", "org_admin"])
def test_enrolled_account_can_be_promoted(client, issuer, committed, role):
    admin = enrolled_admin(committed)
    player = account(committed)
    factor(committed.conn, player)
    auth = headers(issuer, admin, "aal2")
    assert promote(client, auth, player, role).status_code == 200
    assert role_of(committed.conn, player) == role
    demoted = client.patch(
        f"/admin/users/{player}",
        json={"role": "player", "organizationId": None},
        headers=auth,
    )
    assert demoted.status_code == 200


# A step up from org admin to admin still needs it
def test_org_admin_needs_two_step_to_become_admin(client, issuer, committed):
    admin = enrolled_admin(committed)
    boss = account(committed, "org_admin")
    res = promote(client, headers(issuer, admin, "aal2"), boss)
    assert error_of(res) == (409, "MFA_SETUP_FIRST")
    assert role_of(committed.conn, boss) == "org_admin"


# A step down is not asked, with or without an authenticator
def test_admin_can_become_org_admin(client, issuer, committed):
    admin = enrolled_admin(committed)
    colleague = account(committed, "admin")
    auth = headers(issuer, admin, "aal2")
    res = promote(client, auth, colleague, "org_admin")
    assert res.status_code == 200
    assert role_of(committed.conn, colleague) == "org_admin"


# Naming a first org admin on a new university needs it too, and a
# refusal creates no university
def test_new_org_admin_needs_two_step(client, issuer, committed):
    admin = enrolled_admin(committed)
    player = account(committed)
    name = f"Unenrolled School {player}"
    body = {"name": name, "orgAdminEmail": email_for(player)}
    auth = headers(issuer, admin, "aal2")
    res = client.post("/admin/orgs", json=body, headers=auth)
    assert error_of(res) == (409, "MFA_SETUP_FIRST")
    assert count(committed.conn, "organizations", "name", name) == 0
    assert role_of(committed.conn, player) == "player"
