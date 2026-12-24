# Author:      Wajid Ali Saleem Chaudhry
# Description: An admin's last authenticator (M4), removed through the
#              real local Supabase Auth, which the API never sees; and
#              what Auth asks for before it changes a password.

import base64
import functools
import hashlib
import hmac
import os
import re
import struct
import subprocess
import time
import uuid
from concurrent.futures import ThreadPoolExecutor

import httpx2
import psycopg
import pytest

from app.domain.terms import TERMS_VERSION
from tests_db.helpers import ADMIN_URL, email_for, enrol
from tests_db.test_api import (
    SUPABASE_URL,
    TURNSTILE_TEST_TOKEN,
    local_anon_key,
)

INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"
NORTHFIELD_ID = "00000000-0000-4000-8000-000000000002"
PASSWORD = "Diagnosis-local-1"  # gitleaks:allow
SECRET = "JBSWY3DPEHPK3PXP"  # what enrol() stores; gitleaks:allow


# Service key of the local stack, to create and delete Auth accounts
@functools.cache
def service_key() -> str:
    if key := os.environ.get("SUPABASE_SERVICE_ROLE_KEY"):
        return key
    status = subprocess.run(
        "npx supabase status -o env",
        shell=True,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return re.search(r'^SERVICE_ROLE_KEY="?([^"\n]+)"?$', status, re.M)[1]


# One call to Supabase Auth with this key and bearer token
def auth_call(method: str, path: str, key: str, token: str = "", body=None):
    return httpx2.request(
        method,
        f"{SUPABASE_URL}/auth/v1/{path}",
        headers={"apikey": key, "Authorization": f"Bearer {token or key}"},
        json=body,
        timeout=30,
    )


# The current 6-digit code for SECRET (RFC 6238)
def totp() -> str:
    counter = struct.pack(">Q", int(time.time()) // 30)
    digest = hmac.digest(base64.b32decode(SECRET), counter, hashlib.sha1)
    start = digest[-1] & 0x0F
    number = int.from_bytes(digest[start : start + 4]) & 0x7FFFFFFF
    return f"{number % 1_000_000:06d}"


# A throwaway account Auth can sign in, removed afterwards; call it
# with a role to get (user_id, authenticator ids)
@pytest.fixture
def make_signed_up():
    made = []
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        # Create the account, its profile and `factors` authenticators
        def make(role: str, factors: int = 1):
            email = email_for(str(uuid.uuid4()))
            key = service_key()
            res = auth_call(
                "POST",
                "admin/users",
                key,
                body={
                    "email": email,
                    "password": PASSWORD,
                    "email_confirm": True,
                },
            )
            assert res.status_code == 200, res.text
            user_id = res.json()["id"]
            made.append(user_id)
            conn.execute(
                "insert into users (id, role, organization_id,"
                " accepted_terms_at, email, terms_version,"
                " age_confirmed_at, confirmed_min_age)"
                " values (%s, %s, %s, now(), %s, %s, now(), 18)",
                [
                    user_id,
                    role,
                    {
                        "admin": INTERNAL_ORG_ID,
                        "org_admin": NORTHFIELD_ID,
                    }.get(role),
                    email,
                    TERMS_VERSION,
                ],
            )
            return user_id, [enrol(conn, user_id) for _ in range(factors)]

        try:
            yield make
        finally:
            conn.execute("delete from auth.users where id = any(%s)", [made])


# Sign in with the password alone: an aal1 access token
def aal1_token(user_id: str) -> str:
    with psycopg.connect(ADMIN_URL) as conn:
        email = conn.execute(
            "select email from auth.users where id = %s", [user_id]
        ).fetchone()[0]
    login = auth_call(
        "POST",
        "token?grant_type=password",
        local_anon_key(),
        body={
            "email": email,
            "password": PASSWORD,
            "gotrue_meta_security": {"captcha_token": TURNSTILE_TEST_TOKEN},
        },
    )
    assert login.status_code == 200, login.text
    return login.json()["access_token"]


# Sign in with the password, then the code: an aal2 access token
def aal2_token(user_id: str, factor_id: str) -> str:
    key = local_anon_key()
    token = aal1_token(user_id)
    challenge = auth_call("POST", f"factors/{factor_id}/challenge", key, token)
    assert challenge.status_code == 200, challenge.text
    verified = auth_call(
        "POST",
        f"factors/{factor_id}/verify",
        key,
        token,
        {"challenge_id": challenge.json()["id"], "code": totp()},
    )
    assert verified.status_code == 200, verified.text
    return verified.json()["access_token"]


# Ask Auth to remove factor_id, as the profile page does
def unenrol(token: str, factor_id: str):
    return auth_call("DELETE", f"factors/{factor_id}", local_anon_key(), token)


# Auth answers a refusal by the trigger with its generic server error
def assert_refused(res) -> None:
    assert res.status_code == 500, res.text


# How many authenticators the account still has
def factors_left(user_id: str) -> int:
    with psycopg.connect(ADMIN_URL) as conn:
        return conn.execute(
            "select count(*) from auth.mfa_factors where user_id = %s",
            [user_id],
        ).fetchone()[0]


# Even with the code entered, the only authenticator of an admin or org
# admin stays
@pytest.mark.parametrize("role", ["admin", "org_admin"])
def test_staff_keep_the_last_authenticator(make_signed_up, role):
    admin, [only] = make_signed_up(role)
    res = unenrol(aal2_token(admin, only), only)
    assert_refused(res)
    assert factors_left(admin) == 1


# With a second one, either can go, but not both
@pytest.mark.parametrize("role", ["admin", "org_admin"])
def test_staff_can_remove_a_spare(make_signed_up, role):
    admin, [first, spare] = make_signed_up(role, factors=2)
    token = aal2_token(admin, first)
    res = unenrol(token, spare)
    assert res.status_code == 200, res.text
    assert_refused(unenrol(token, first))
    assert factors_left(admin) == 1


# A removal made while the account is being promoted waits, then is
# refused, so no admin or org admin ends up without an authenticator
@pytest.mark.parametrize(
    "role, org_id",
    [("admin", INTERNAL_ORG_ID), ("org_admin", NORTHFIELD_ID)],
)
def test_removal_waits_for_a_promotion(make_signed_up, role, org_id):
    player, [only] = make_signed_up("player")
    token = aal2_token(player, only)
    with ThreadPoolExecutor(max_workers=1) as threads:
        with psycopg.connect(ADMIN_URL) as conn:
            conn.execute(
                "update users set role = %s, organization_id = %s"
                " where id = %s",
                [role, org_id, player],
            )
            removal = threads.submit(unenrol, token, only)
            time.sleep(1)
            assert not removal.done()
        assert_refused(removal.result(timeout=30))
    assert factors_left(player) == 1


# Anyone else may turn two-step sign-in off
def test_player_can_remove_the_last_one(make_signed_up):
    player, [only] = make_signed_up("player")
    res = unenrol(aal2_token(player, only), only)
    assert res.status_code == 200, res.text
    assert factors_left(player) == 0


# Auth deleting the whole account takes the authenticator with it
def test_auth_can_still_delete_an_admin(make_signed_up):
    admin, _ = make_signed_up("admin")
    res = auth_call("DELETE", f"admin/users/{admin}", service_key())
    assert res.status_code == 200, res.text
    assert factors_left(admin) == 0


# --- Changing a password ---


# A session signed in with a password needs that password again to set
# a new one (require_current_password in supabase/config.toml). On a
# throwaway account: with the setting off, the change goes through.
@pytest.mark.parametrize(
    ("extra", "status", "code"),
    [
        ({}, 400, "current_password_required"),
        (
            {"current_password": "not-the-one"},
            400,
            "current_password_invalid",
        ),
        ({"current_password": PASSWORD}, 200, None),
    ],
    ids=["missing", "wrong", "right"],
)
def test_new_password_needs_the_current_one(
    make_signed_up, extra, status, code
):
    user_id, _ = make_signed_up("player", factors=0)
    res = auth_call(
        "PUT",
        "user",
        local_anon_key(),
        aal1_token(user_id),
        {"password": "Another-local-1", **extra},  # gitleaks:allow
    )
    assert res.status_code == status, res.text
    assert res.json().get("error_code") == code
