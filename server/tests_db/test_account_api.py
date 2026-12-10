# Author:      Wajid Ali Saleem Chaudhry
# Description: API tests for Phase 6 accounts (S21) against the local
#              Supabase stack — DELETE /me with its recent-password
#              rule, leftover tokens after deletion, the daily activity
#              touch and the never-zero-admins guard.

import time

import pytest
from fastapi.testclient import TestClient

from app.db.pool import create_pool
from app.domain.errors import DomainError
from app.domain.models import Actor
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from app.services import members
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import API_URL, email_for

TERMS = TERMS_VERSION  # current terms, sent by sign-up

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"

GONE = "eeeeeeee-eeee-4eee-8eee-000000000001"
SECOND_ADMIN = "eeeeeeee-eeee-4eee-8eee-000000000002"

# --- Setup ---


# The API's real pool, as the least-privilege role
@pytest.fixture(scope="module")
def pool():
    pool = create_pool(API_URL)
    yield pool
    pool.close()


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


# The app under test, verifying tokens with the test key
@pytest.fixture(scope="module")
def client(pool, issuer):
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client


# Auth header whose password was typed `seconds_ago` (None = no amr)
def headers(issuer, user_id, seconds_ago=0, email=None):
    claims = {"email": email or email_for(user_id)}
    if seconds_ago is not None:
        typed = int(time.time()) - seconds_ago
        claims["amr"] = [{"method": "password", "timestamp": typed}]
    return issuer.auth(user_id, claims=claims)


# Error code of a JSON error reply
def code(res) -> str:
    return res.json()["error"]["code"]


# Rows left for user_id in auth.users and users
def rows_left(conn, user_id: str) -> tuple[int, int]:
    row = conn.execute(
        "select (select count(*) from auth.users where id = %(id)s) a,"
        " (select count(*) from users where id = %(id)s) p",
        {"id": user_id},
    ).fetchone()
    return (row["a"], row["p"])


# --- DELETE /me ---


# A recent password sign-in can delete the account
def test_delete_me_removes_the_account(client, issuer, committed):
    committed.account(GONE)
    res = client.delete("/me", headers=headers(issuer, GONE))
    assert res.status_code == 204
    assert rows_left(committed.conn, GONE) == (0, 0)


# An old or password-less sign-in must re-enter the password
@pytest.mark.parametrize(
    "seconds_ago",
    [None, 11 * 60],
    ids=["no-password-sign-in", "password-too-old"],
)
def test_delete_me_needs_a_recent_password(
    client, issuer, committed, seconds_ago
):
    committed.account(GONE)
    res = client.delete("/me", headers=headers(issuer, GONE, seconds_ago))
    # 403, not 401: the client must not sign the user out
    assert (res.status_code, code(res)) == (403, "REAUTH_REQUIRED")
    assert rows_left(committed.conn, GONE) == (1, 1)


# The last internal admin is told what to do instead
def test_delete_me_refuses_the_last_internal_admin(client, issuer, committed):
    res = client.delete(
        "/me", headers=headers(issuer, ADMIN_ID, email="admin@example.com")
    )
    assert (res.status_code, code(res)) == (409, "LAST_ADMIN")
    assert (
        "Make another user an internal admin"
        in (res.json()["error"]["message"])
    )
    assert rows_left(committed.conn, ADMIN_ID) == (1, 1)


# A deleted account's token is told to sign out everywhere
def test_leftover_token_after_deletion(client, issuer, committed):
    committed.account(GONE)
    auth = headers(issuer, GONE)
    assert client.delete("/me", headers=auth).status_code == 204

    # Other devices are told to sign out, not to finish signing up
    res = client.get("/me", headers=auth)
    assert (res.status_code, code(res)) == (401, "ACCOUNT_DELETED")
    # Creating a profile can't bring the account back
    res = client.post(
        "/me",
        json={
            "acceptedTerms": True,
            "termsVersion": TERMS,
            "confirmedMinAge": 18,
        },
        headers=auth,
    )
    assert (res.status_code, code(res)) == (401, "ACCOUNT_DELETED")
    assert rows_left(committed.conn, GONE) == (0, 0)


# A new account without a profile yet is still asked to finish
# signing up (403), not told it was deleted
def test_missing_profile_with_live_account_is_403(client, issuer, committed):
    committed.account(GONE, profile=False)
    res = client.get("/me", headers=headers(issuer, GONE))
    assert (res.status_code, code(res)) == (403, "PROFILE_REQUIRED")


# --- Activity touch ---


# last_active_at and retention_warned_at of user_id, as dates
def activity(conn, user_id: str) -> dict:
    return conn.execute(
        "select last_active_at::date::text active,"
        " retention_warned_at is not null warned"
        " from users where id = %s",
        [user_id],
    ).fetchone()


# Coming back refreshes activity and cancels a warning
def test_old_activity_is_refreshed_and_warning_cleared(
    client, issuer, committed
):
    committed.account(GONE)
    committed.conn.execute(
        "update users set last_active_at = '2025-01-01',"
        " retention_warned_at = '2026-10-01' where id = %s",
        [GONE],
    )
    assert client.get("/me", headers=headers(issuer, GONE)).status_code == 200
    row = activity(committed.conn, GONE)
    assert row["active"] != "2025-01-01"
    assert row["warned"] is False


# Activity is written at most once a day
def test_recent_activity_is_not_rewritten(client, issuer, committed):
    committed.account(GONE)
    committed.conn.execute(
        "update users set last_active_at = now() - interval '2 hours'"
        " where id = %s",
        [GONE],
    )
    before = committed.conn.execute(
        "select last_active_at from users where id = %s", [GONE]
    ).fetchone()["last_active_at"]
    assert client.get("/me", headers=headers(issuer, GONE)).status_code == 200
    after = committed.conn.execute(
        "select last_active_at from users where id = %s", [GONE]
    ).fetchone()["last_active_at"]
    assert after == before


# --- Never zero internal admins ---


# An admin may demote another admin while one remains
def test_admin_may_demote_another_admin(pool, committed):
    committed.account(SECOND_ADMIN, role="admin", org_id=INTERNAL_ORG_ID)
    caller = Actor(ADMIN_ID, "admin", INTERNAL_ORG_ID)
    profile = members.place_user(
        pool, caller, SECOND_ADMIN, "author", INTERNAL_ORG_ID
    )
    assert profile["role"] == "author"


# A demoted admin's in-flight request can't remove the last admin
def test_stale_admin_cannot_demote_the_last_other_admin(pool, committed):
    # SECOND_ADMIN was demoted a moment ago, but its request read its
    # role before that and still believes it is an admin
    committed.account(SECOND_ADMIN, role="author", org_id=INTERNAL_ORG_ID)
    stale = Actor(SECOND_ADMIN, "admin", INTERNAL_ORG_ID)
    with pytest.raises(DomainError) as raised:
        members.place_user(pool, stale, ADMIN_ID, "author", INTERNAL_ORG_ID)
    assert raised.value.code == "LAST_ADMIN"
    role = committed.conn.execute(
        "select role from users where id = %s", [ADMIN_ID]
    ).fetchone()["role"]
    assert role == "admin"
