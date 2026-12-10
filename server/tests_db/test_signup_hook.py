# Author:      Wajid Ali Saleem Chaudhry
# Description: The sign-up consent hook (H10): what it accepts and
#              refuses, who may run it, and that Supabase Auth calls it.

import uuid

import httpx2
import psycopg
import pytest
from psycopg.types.json import Jsonb

from app.domain.terms import TERMS_VERSION
from tests_db.helpers import ADMIN_URL, error_code
from tests_db.test_api import (
    SUPABASE_URL,
    TURNSTILE_TEST_TOKEN,
    local_anon_key,
)

CALL = "select app_private.before_user_created(%s) as reply"

# What the sign-up form sends
CONSENT = {
    "accepted_terms": True,
    "terms_version": TERMS_VERSION,
    "age_confirmed": 18,
}


# The hook's reply for a new user carrying this metadata
def reply_for(conn, metadata) -> dict:
    event = {"user": {"user_metadata": metadata}}
    return conn.execute(CALL, [Jsonb(event)]).fetchone()["reply"]


# The form's own fields pass, as does a higher age
@pytest.mark.parametrize("extra", [{}, {"age_confirmed": 18}])
def test_consent_is_accepted(admin, extra):
    assert reply_for(admin, CONSENT | extra) == {}


# Missing, false, too young or wrongly typed values are refused
@pytest.mark.parametrize(
    "metadata",
    [
        None,
        {},
        "yes",
        CONSENT | {"accepted_terms": False},
        CONSENT | {"accepted_terms": "true"},
        CONSENT | {"age_confirmed": 17},
        CONSENT | {"age_confirmed": "18"},
        CONSENT | {"age_confirmed": None},
        CONSENT | {"terms_version": "  "},
        CONSENT | {"terms_version": "x" * 41},
        CONSENT | {"terms_version": 1},
        {k: v for k, v in CONSENT.items() if k != "terms_version"},
    ],
)
def test_missing_consent_is_refused(admin, metadata):
    assert reply_for(admin, metadata)["error"]["http_code"] == 400


# A call with nothing declared, for the permission checks
BARE_CALL = "select app_private.before_user_created('{}'::jsonb)"


# The browser and service roles may not run it
@pytest.mark.parametrize("role", ["anon", "authenticated", "service_role"])
def test_other_roles_cannot_run_the_hook(admin, role):
    admin.execute(f"set local role {role}")
    assert error_code(admin, BARE_CALL) == "42501"


# Nor may the API's own login
def test_the_api_cannot_run_the_hook(api):
    assert error_code(api, BARE_CALL) == "42501"


# A direct call to Supabase Auth, as someone skipping the form would
def sign_up(email: str, metadata: dict):
    return httpx2.post(
        f"{SUPABASE_URL}/auth/v1/signup",
        headers={"apikey": local_anon_key()},
        json={
            "email": email,
            "password": "Diagnosis-local-1",  # gitleaks:allow
            "data": metadata,
            "gotrue_meta_security": {"captcha_token": TURNSTILE_TEST_TOKEN},
        },
        timeout=30,
    )


# The running Auth service refuses a bare sign-up and creates the
# account once consent is declared (needs the hook enabled in config)
def test_auth_calls_the_hook():
    email = f"{uuid.uuid4()}-hook@example.com"
    count = "select count(*) from auth.users where email = %s"
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        try:
            refused = sign_up(email, {})
            assert refused.status_code == 400
            assert "Accept the terms" in refused.text
            assert conn.execute(count, [email]).fetchone()[0] == 0

            created = sign_up(email, CONSENT)
            assert created.status_code == 200, created.text
            assert conn.execute(count, [email]).fetchone()[0] == 1
        finally:
            conn.execute("delete from auth.users where email = %s", [email])
