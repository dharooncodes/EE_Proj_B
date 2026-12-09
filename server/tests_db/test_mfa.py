# Author:      Wajid Ali Saleem Chaudhry
# Description: Two-step sign-in (M4) against the local Supabase stack —
#              who must reach aal2 before the API serves them, and what
#              counts as an enrolled authenticator.

import re
import time
import uuid

import httpx2
import psycopg
import pytest
from fastapi.testclient import TestClient

from app.api.ratelimit import SIGNED_IN, RateLimiter
from app.db.pool import create_pool
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from tests.helpers import TestIssuer
from tests_db.helpers import ADMIN_URL, API_URL, email_for, error_code
from tests_db.test_api import (
    SEED_PLAYER_ID,
    SUPABASE_URL,
    local_anon_key,
    real_login_token,
)

INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"
NORTHFIELD_ID = "00000000-0000-4000-8000-000000000002"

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
    return TestIssuer()


# The app under test, verifying tokens with the test key
@pytest.fixture(scope="module")
def client(pool, issuer):
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client


# Auth header for a session at this level (None = no aal claim)
def headers(issuer, user_id: str, aal: str | None = "aal1"):
    claims = {"email": email_for(user_id), "aal": aal}
    return issuer.auth(user_id, claims=claims)


# A committed account; admins belong to the internal org, org admins to
# the seed university
def account(committed, role: str = "player") -> str:
    orgs = {"admin": INTERNAL_ORG_ID, "org_admin": NORTHFIELD_ID}
    org_id = orgs.get(role)
    return committed.account(str(uuid.uuid4()), role=role, org_id=org_id)


# Give user_id an authenticator in this state; returns its id
def factor(conn, user_id: str, status: str = "verified") -> str:
    factor_id = str(uuid.uuid4())
    conn.execute(
        "insert into auth.mfa_factors (id, user_id, friendly_name,"
        " factor_type, status, secret, created_at, updated_at)"
        " values (%s, %s, %s, 'totp', %s, 'JBSWY3DPEHPK3PXP',"
        " now(), now())",
        [factor_id, user_id, f"Phone {status}", status],
    )
    return factor_id


# Status and error code (None on success) of GET path
def get(client, auth, path: str = "/me"):
    res = client.get(path, headers=auth)
    error = None if res.status_code < 400 else res.json()["error"]["code"]
    return res.status_code, error


# --- Admins ---


# An admin or org admin with no authenticator is told to set one up,
# even on a token that says aal2
@pytest.mark.parametrize("aal", ["aal1", "aal2"])
@pytest.mark.parametrize("role", ["admin", "org_admin"])
@pytest.mark.parametrize("path", ["/me", "/admin/users", "/org", "/cases"])
def test_staff_without_factor_must_set_up(
    client, issuer, committed, path, role, aal
):
    user_id = account(committed, role)
    reply = get(client, headers(issuer, user_id, aal), path)
    assert reply == (403, "MFA_SETUP_REQUIRED")


# An aal1 session of an enrolled admin must enter the code
def test_enrolled_admin_at_aal1_must_verify(client, issuer, committed):
    admin = account(committed, "admin")
    factor(committed.conn, admin)
    reply = get(client, headers(issuer, admin), "/admin/users")
    assert reply == (403, "MFA_REQUIRED")


# A token without the claim is treated as aal1
def test_admin_without_aal_claim_is_refused(client, issuer, committed):
    admin = account(committed, "admin")
    factor(committed.conn, admin)
    reply = get(client, headers(issuer, admin, aal=None), "/admin/users")
    assert reply == (403, "MFA_REQUIRED")


# Once the code is accepted the admin routes open
def test_admin_at_aal2_is_served(client, issuer, committed):
    admin = account(committed, "admin")
    factor(committed.conn, admin)
    reply = get(client, headers(issuer, admin, "aal2"), "/admin/users")
    assert reply == (200, None)


# --- Everyone else ---


# A player who never enrolled signs in with a password alone
def test_player_without_factor_is_served(client, issuer, committed):
    player = account(committed)
    assert get(client, headers(issuer, player)) == (200, None)


# Once enrolled, the password alone is not enough for anyone
def test_enrolled_player_must_verify(client, issuer, committed):
    player = account(committed)
    factor(committed.conn, player)
    assert get(client, headers(issuer, player)) == (403, "MFA_REQUIRED")
    assert get(client, headers(issuer, player, "aal2")) == (200, None)


# An enrolment never confirmed with a code locks nobody out
def test_unverified_factor_is_not_enforced(client, issuer, committed):
    player = account(committed)
    factor(committed.conn, player, status="unverified")
    assert get(client, headers(issuer, player)) == (200, None)


# --- Every route ---


# Every route that acts on an account refuses a password-only session,
# so a new route that skips the check fails here. Read from the API's
# own schema; POST /me needs a valid body and has its own test. The
# password was typed just now, as by someone who stole it, so routes
# that want a recent one get as far as the code check.
@pytest.mark.parametrize("role", ["player", "admin", "org_admin"])
def test_every_route_needs_the_code(client, issuer, committed, role):
    user_id = account(committed, role)
    factor(committed.conn, user_id)
    typed = [{"method": "password", "timestamp": int(time.time())}]
    claims = {"email": email_for(user_id), "aal": "aal1", "amr": typed}
    auth = issuer.auth(user_id, claims=claims)
    checked = 0
    for path, operations in client.app.openapi()["paths"].items():
        url = re.sub(r"\{[^}]+\}", str(uuid.uuid4()), path)
        for method in operations:
            if path == "/health" or (method, path) == ("post", "/me"):
                continue
            res = client.request(method.upper(), url, headers=auth)
            reply = (res.status_code, res.json()["error"]["code"])
            assert reply == (403, "MFA_REQUIRED"), (method, path)
            checked += 1
    assert checked > 40


# --- Rate limits ---


# Whoever has only the password can use up the aal1 allowance, not the
# one the account's owner gets after the code
def test_aal1_calls_leave_the_aal2_allowance(pool, issuer, committed):
    player = account(committed)
    factor(committed.conn, player)
    # Frozen clock: the window can't roll over partway through
    limiter = RateLimiter(clock=lambda: 0.0)
    app = create_app(pool, issuer.verifier, limiter=limiter)
    with TestClient(app) as limited:
        stolen = headers(issuer, player)
        codes = [
            limited.get("/me", headers=stolen).status_code
            for _ in range(SIGNED_IN.max + 1)
        ]
        assert codes == [403] * SIGNED_IN.max + [429]
        owner = headers(issuer, player, "aal2")
        assert get(limited, owner) == (200, None)


# --- Supabase itself ---


# The seed player's verified authenticator (its id), removed afterwards
@pytest.fixture
def enrolled_seed_player():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        factor_id = factor(conn, SEED_PLAYER_ID)
        try:
            yield factor_id
        finally:
            conn.execute(
                "delete from auth.mfa_factors where user_id = %s",
                [SEED_PLAYER_ID],
            )


# The API's rule only holds if a password alone cannot add another
# authenticator, remove one, or change the password or email. Supabase
# Auth enforces that, so check the version in use still does.
@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "factors", {"factor_type": "totp", "friendly_name": "x"}),
        ("PUT", "user", {"password": "another-local-password"}),
        ("PUT", "user", {"email": "taken-over@example.com"}),
        ("DELETE", "factors/{factor_id}", None),
    ],
    ids=["enrol", "password", "email", "unenrol"],
)
def test_supabase_refuses_aal1_changes(
    enrolled_seed_player, method, path, body
):
    res = httpx2.request(
        method,
        f"{SUPABASE_URL}/auth/v1/"
        + path.format(factor_id=enrolled_seed_player),
        headers={
            "apikey": local_anon_key(),
            "Authorization": f"Bearer {real_login_token()}",
        },
        json=body,
        timeout=30,
    )
    # Unenrol is refused with 422, the others with 401 or 403; the code
    # says why
    assert res.status_code in (401, 403, 422), res.text
    assert res.json()["error_code"] == "insufficient_aal"


# --- POST /me ---


# The sign-up call on an existing account returns the profile, so it
# needs the code too
def test_repeat_sign_up_needs_the_code(client, issuer, committed):
    player = account(committed)
    factor(committed.conn, player)
    body = {
        "acceptedTerms": True,
        "termsVersion": TERMS_VERSION,
        "confirmedMinAge": 16,
    }
    res = client.post("/me", json=body, headers=headers(issuer, player))
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "MFA_REQUIRED"


# --- Database ---


# The API may ask the question but cannot read the factors itself
def test_api_role_cannot_read_factors(api):
    assert error_code(api, "select secret from auth.mfa_factors") == "42501"


# Deleting the sign-in account takes its authenticators with it
def test_factors_go_with_the_account(admin):
    user_id = str(uuid.uuid4())
    admin.execute(
        "insert into auth.users (id, aud, role, email)"
        " values (%s, 'authenticated', 'authenticated', %s)",
        [user_id, email_for(user_id)],
    )
    factor(admin, user_id)
    admin.execute("delete from auth.users where id = %s", [user_id])
    left = admin.execute(
        "select count(*) as n from auth.mfa_factors where user_id = %s",
        [user_id],
    ).fetchone()
    assert left["n"] == 0
