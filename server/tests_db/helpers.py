# Author:      Wajid Ali Saleem Chaudhry
# Description: Helpers shared by the database test files.

import os
import uuid

import psycopg

from app.domain.terms import TERMS_VERSION

# Local-only defaults from `npx supabase start` and supabase/seed.sql
LOCAL_DB = "127.0.0.1:54322/postgres"
ADMIN_URL = os.environ.get(
    "TEST_ADMIN_DATABASE_URL",
    f"postgresql://postgres:postgres@{LOCAL_DB}",  # gitleaks:allow
)
API_URL = os.environ.get(
    "TEST_API_DATABASE_URL",
    f"postgresql://api_server:api-local-dev@{LOCAL_DB}",  # gitleaks:allow
)
JOB_URL = os.environ.get(
    "TEST_JOB_DATABASE_URL",
    f"postgresql://retention:job-local-dev@{LOCAL_DB}",  # gitleaks:allow
)


# What retention_policy holds (set by the H7 migration)
IDLE_DAYS = 730
WARN_DAYS = 30
AUTH_AUDIT_DAYS = 90


# The address make_account gives user_id (the whole id, so random ids
# never collide on auth.users' unique email)
def email_for(user_id: str) -> str:
    return f"{user_id}-test@example.com"


# Create a sign-in account (and, unless profile=False, its profile) for
# one test; created_at is a timestamp literal, e.g. "2020-01-01"
def make_account(
    conn,
    user_id: str,
    role: str = "player",
    org_id: str | None = None,
    profile: bool = True,
    created_at: str = "now",
) -> str:
    email = email_for(user_id)
    conn.execute(
        "insert into auth.users (id, aud, role, email, created_at)"
        " values (%s, 'authenticated', 'authenticated', %s,"
        " %s::timestamptz)",
        [user_id, email, created_at],
    )
    if profile:
        conn.execute(
            "insert into users (id, role, organization_id, accepted_terms_at,"
            " email, terms_version, age_confirmed_at, confirmed_min_age)"
            " values (%s, %s, %s, now(), %s, %s, now(), 16)",
            [user_id, role, org_id, email, TERMS_VERSION],
        )
    return user_id


# Give user_id a verified authenticator, as every admin and org admin
# the API serves must have one (M4, H20); returns its id
def enrol(conn, user_id: str) -> str:
    factor_id = str(uuid.uuid4())
    conn.execute(
        "insert into auth.mfa_factors (id, user_id, friendly_name,"
        " factor_type, status, secret, created_at, updated_at)"
        " values (%s, %s, %s, 'totp', 'verified', 'JBSWY3DPEHPK3PXP',"
        " now(), now())",
        [factor_id, user_id, f"Test {factor_id}"],
    )
    return factor_id


# SQLSTATE a statement fails with. Runs in a savepoint, so the test's
# transaction stays usable afterwards.
def error_code(conn, sql: str, params=None) -> str:
    try:
        with conn.transaction():
            conn.execute(sql, params)
    except psycopg.Error as error:
        return error.sqlstate
    raise AssertionError(f"Expected statement to fail: {sql}")
