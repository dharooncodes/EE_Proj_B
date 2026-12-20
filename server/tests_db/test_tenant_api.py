# Author:      Wajid Ali Saleem Chaudhry
# Description: API and database tests for university offboarding (H2)
#              against the local Supabase stack — the export's contents
#              and limits, every deletion safeguard, and proof that a
#              deletion leaves other tenants and outsiders untouched.

import json
import time
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.api.ratelimit import ORG_EXPORTS, RateLimiter
from app.db.pool import create_pool
from app.main import create_app
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import (
    ADMIN_URL,
    API_URL,
    email_for,
    enrol,
    error_code,
    make_account,
)

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
INTERNAL_ORG = "00000000-0000-4000-8000-000000000001"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
MISSING = "00000000-0000-4000-8000-0000000000ff"

# This file's accounts
STUDENT = "cccccccc-cccc-4ccc-8ccc-000000000001"  # doomed org player
WRITER = "cccccccc-cccc-4ccc-8ccc-000000000002"  # doomed org author
ORG_ADMIN = "cccccccc-cccc-4ccc-8ccc-000000000003"  # doomed org admin
KEPT_STUDENT = "cccccccc-cccc-4ccc-8ccc-000000000004"  # other org
FORMER = "cccccccc-cccc-4ccc-8ccc-000000000005"  # left the doomed org
USERS = [STUDENT, WRITER, ORG_ADMIN, KEPT_STUDENT, FORMER]
DOOMED_MEMBERS = {STUDENT, WRITER, ORG_ADMIN}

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


# The app under test, rate limits off
@pytest.fixture(scope="module")
def client(pool, issuer):
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client


# Internal admin auth whose password was typed `seconds_ago`
def admin_auth(issuer, seconds_ago=0):
    typed = int(time.time()) - seconds_ago
    return issuer.auth(
        ADMIN_ID,
        claims={
            "email": "admin@example.com",
            "amr": [{"method": "password", "timestamp": typed}],
        },
    )


# Status code and error code of a failed reply
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# A started attempt by user_id on case_id; returns its id
def attempt(conn, user_id: str, case_id: str) -> str:
    return conn.execute(
        "insert into player_sessions (user_id, case_id, moves_remaining,"
        " starting_points, points_remaining)"
        " values (%s, %s, 10, 1000, 1000) returning id::text as id",
        [user_id, case_id],
    ).fetchone()["id"]


# Two universities: "doomed" with three members, a public case they
# wrote and attempts on it, and "kept" with a student of its own.
# FORMER joined and left doomed, so only role history points at it.
class World:
    # Build it all through an autocommit superuser connection
    def __init__(self, conn):
        self.conn = conn
        tag = uuid.uuid4().hex[:8]
        self.doomed_name = f"Doomed University {tag}"
        self.doomed = self._org(self.doomed_name)
        self.kept = self._org(f"Kept University {tag}")
        make_account(conn, STUDENT, org_id=self.doomed)
        make_account(conn, WRITER, role="author", org_id=self.doomed)
        make_account(conn, ORG_ADMIN, role="org_admin", org_id=self.doomed)
        enrol(conn, ORG_ADMIN)
        make_account(conn, KEPT_STUDENT, org_id=self.kept)
        make_account(conn, FORMER)
        for from_org, to_org, reason in (
            (None, self.doomed, "join"),
            (self.doomed, None, "leave"),
        ):
            conn.execute(
                "insert into role_changes (user_id, changed_by, from_role,"
                " to_role, from_org_id, to_org_id, reason)"
                " values (%s, %s, 'player', 'player', %s, %s, %s)",
                [FORMER, FORMER, from_org, to_org, reason],
            )
        self.case = conn.execute(
            "insert into cases (organization_id, created_by, title,"
            " summary, difficulty, status, visibility, correct_category_id,"
            " patient_name, patient_age, patient_sex, discipline_id)"
            " select %s, %s, 'Doomed case', summary, difficulty,"
            " 'published', 'public', correct_category_id, patient_name,"
            " patient_age, patient_sex, discipline_id"
            " from cases where id = %s returning id::text as id",
            [self.doomed, WRITER, PUBLIC_CASE_ID],
        ).fetchone()["id"]
        conn.execute(
            "insert into patient_history (case_id, section, body, position)"
            " values (%s, 'presenting', 'Cough for weeks', 1)",
            [self.case],
        )
        self.student_public = attempt(conn, STUDENT, PUBLIC_CASE_ID)
        conn.execute(
            "insert into session_notes (session_id, body)"
            " values (%s, 'STUDENT-NOTE')",
            [self.student_public],
        )
        self.student_own = attempt(conn, STUDENT, self.case)
        self.outsider_own = attempt(conn, KEPT_STUDENT, self.case)
        self.outsider_public = attempt(conn, KEPT_STUDENT, PUBLIC_CASE_ID)
        conn.execute(
            "insert into session_notes (session_id, body)"
            " values (%s, 'KEPT-NOTE')",
            [self.outsider_public],
        )

    # A new university; returns its id
    def _org(self, name: str) -> str:
        return self.conn.execute(
            "insert into organizations (name, type) values (%s,"
            " 'university') returning id::text as id",
            [name],
        ).fetchone()["id"]

    # Remove whatever is left, in foreign-key order
    def clean(self):
        orgs = [self.doomed, self.kept]
        conn = self.conn
        conn.execute(
            "delete from player_sessions where user_id = any(%s::uuid[])"
            " or case_id in (select id from cases"
            " where organization_id = any(%s::uuid[]))",
            [USERS, orgs],
        )
        conn.execute(
            "delete from cases where organization_id = any(%s::uuid[])",
            [orgs],
        )
        conn.execute("delete from auth.users where id = any(%s)", [USERS])
        conn.execute(
            "delete from role_changes where from_org_id = any(%s::uuid[])"
            " or to_org_id = any(%s::uuid[])",
            [orgs, orgs],
        )
        conn.execute(
            "delete from audit_events where target_id = any(%s::uuid[])",
            [orgs],
        )
        conn.execute(
            "delete from organizations where id = any(%s::uuid[])", [orgs]
        )

    # How many rows of table match a where clause
    def count(self, table: str, where: str, params) -> int:
        return self.conn.execute(
            f"select count(*) n from {table} where {where}", params
        ).fetchone()["n"]


# A fresh world per test, always cleaned up
@pytest.fixture
def world():
    with psycopg.connect(
        ADMIN_URL, row_factory=dict_row, autocommit=True
    ) as conn:
        built = World(conn)
        try:
            yield built
        finally:
            built.clean()


# --- Export ---


# The export holds the members, the case in editor format and every
# attempt by a member; outsiders appear only as counts
def test_export_holds_the_university_and_no_one_else(client, issuer, world):
    res = client.get(
        f"/admin/orgs/{world.doomed}/export", headers=admin_auth(issuer)
    )
    assert res.status_code == 200
    assert res.headers["content-disposition"].startswith(
        f'attachment; filename="org-export-{world.doomed}-'
    )
    assert res.headers["cache-control"] == "no-store"
    data = res.json()

    assert data["format"] == "diagnosis-unknown-org-export"
    assert data["organization"]["name"] == world.doomed_name
    assert {m["id"] for m in data["members"]} == DOOMED_MEMBERS
    assert {m["email"] for m in data["members"]} == {
        email_for(user) for user in DOOMED_MEMBERS
    }

    [case] = data["cases"]
    assert case["id"] == world.case
    assert case["createdBy"] == WRITER
    assert case["history"][0]["body"] == "Cough for weeks"
    assert case["clinicalReviewedOn"] is None  # H6 fields are exported
    assert "contentChangedAt" in case

    by_id = {a["id"]: a for a in data["attempts"]}
    assert set(by_id) == {world.student_public, world.student_own}
    assert [n["body"] for n in by_id[world.student_public]["notes"]] == [
        "STUDENT-NOTE"
    ]
    assert data["outsidePlays"] == [
        {
            "case": {"id": world.case, "title": "Doomed case"},
            "attempts": 1,
            "players": 1,
        }
    ]

    text = json.dumps(data)
    for leaked in (KEPT_STUDENT, "KEPT-NOTE", FORMER, ADMIN_ID):
        assert leaked not in text


# Only internal admins may export, and a missing org is a 404
def test_export_is_admin_only(client, issuer, world):
    path = f"/admin/orgs/{world.doomed}/export"
    as_org_admin = issuer.auth(ORG_ADMIN)
    assert error_of(client.get(path, headers=as_org_admin)) == (
        403,
        "FORBIDDEN",
    )
    missing = client.get(
        f"/admin/orgs/{MISSING}/export", headers=admin_auth(issuer)
    )
    assert error_of(missing) == (404, "NOT_FOUND")


# Each export reads a whole university, so an admin gets 10 an hour
def test_export_is_rate_limited(pool, issuer, world):
    # Frozen clock: the window can't roll over partway through
    limiter = RateLimiter(clock=lambda: 0.0)
    app = create_app(pool, issuer.verifier, limiter=limiter)
    path = f"/admin/orgs/{world.kept}/export"
    with TestClient(app) as limited:
        codes = [
            limited.get(path, headers=admin_auth(issuer)).status_code
            for _ in range(ORG_EXPORTS.max + 1)
        ]
    assert codes == [200] * ORG_EXPORTS.max + [429]


# --- Deletion ---


# Delete the doomed org through the API with this typed name
def delete(client, issuer, org_id, name, seconds_ago=0):
    return client.request(
        "DELETE",
        f"/admin/orgs/{org_id}",
        json={"confirmName": name},
        headers=admin_auth(issuer, seconds_ago),
    )


# Deleting removes the org, its case and every attempt on it, and all
# its members; the other university, the outsider's own data and the
# former member survive; one audit row records the counts
def test_delete_removes_the_university_only(client, issuer, world):
    res = delete(client, issuer, world.doomed, f"  {world.doomed_name} ")
    assert res.status_code == 200
    assert res.json() == {
        "name": world.doomed_name,
        "members": 3,
        "cases": 1,
        "attemptsOnCases": 2,
    }

    count = world.count
    assert count("organizations", "id = %s", [world.doomed]) == 0
    assert count("cases", "organization_id = %s", [world.doomed]) == 0
    members = list(DOOMED_MEMBERS)
    assert count("auth.users", "id = any(%s::uuid[])", [members]) == 0
    assert count("users", "id = any(%s::uuid[])", [members]) == 0
    assert count("player_sessions", "case_id = %s", [world.case]) == 0
    # Members' attempts on the public library go with their accounts
    assert count("player_sessions", "id = %s", [world.student_public]) == 0
    assert (
        count(
            "role_changes",
            "from_org_id = %s or to_org_id = %s",
            [world.doomed, world.doomed],
        )
        == 0
    )

    # Everyone and everything else is untouched
    assert count("organizations", "id = %s", [world.kept]) == 1
    assert count("users", "id = %s", [KEPT_STUDENT]) == 1
    assert count("users", "id = %s", [FORMER]) == 1
    assert count("player_sessions", "id = %s", [world.outsider_public]) == 1
    assert count("session_notes", "body = 'KEPT-NOTE'", []) == 1
    assert count("cases", "id = %s", [PUBLIC_CASE_ID]) == 1

    audit = world.conn.execute(
        "select actor_id::text, action, target_type, summary"
        " from audit_events where target_id = %s",
        [world.doomed],
    ).fetchall()
    assert audit == [
        {
            "actor_id": ADMIN_ID,
            "action": "org.delete",
            "target_type": "organization",
            "summary": res.json(),
        }
    ]
    gone = client.get(f"/admin/orgs/{world.doomed}", headers=admin_auth(issuer))
    assert gone.status_code == 404


# Audit rows about a deleted member lose the member's id
def test_delete_clears_audit_targets_of_members(client, issuer, world):
    row = world.conn.execute(
        "insert into audit_events (actor_id, action, target_type,"
        " target_id) values (%s, 'member.role_change', 'user', %s)"
        " returning id",
        [ADMIN_ID, STUDENT],
    ).fetchone()
    res = delete(client, issuer, world.doomed, world.doomed_name)
    assert res.status_code == 200
    assert not world.count("audit_events", "target_id = %s", [STUDENT])
    assert world.count("audit_events", "id = %s", [row["id"]]) == 1
    cleared = "id = %s and target_id is null"
    assert world.count("audit_events", cleared, [row["id"]]) == 1


# A wrong or wrongly-cased name deletes nothing
@pytest.mark.parametrize("typed", ["Doomed", "doomed university"])
def test_delete_needs_the_exact_name(client, issuer, world, typed):
    res = delete(client, issuer, world.doomed, typed)
    assert error_of(res) == (400, "CONFIRMATION_MISMATCH")
    assert world.count("users", "id = %s", [STUDENT]) == 1
    assert world.count("organizations", "id = %s", [world.doomed]) == 1


# An old sign-in must type the password again first (403, not 401)
def test_delete_needs_a_recent_password(client, issuer, world):
    res = delete(client, issuer, world.doomed, world.doomed_name, 11 * 60)
    assert error_of(res) == (403, "REAUTH_REQUIRED")
    assert world.count("organizations", "id = %s", [world.doomed]) == 1


# The internal org can never be deleted; a missing org is a 404
def test_delete_refuses_internal_and_missing_orgs(client, issuer, world):
    internal = delete(client, issuer, INTERNAL_ORG, "Diagnosis Unknown")
    assert error_of(internal) == (409, "PROTECTED_ORG")
    assert world.count("users", "id = %s", [ADMIN_ID]) == 1
    missing = delete(client, issuer, MISSING, "Anything")
    assert error_of(missing) == (404, "NOT_FOUND")


# Org admins can't delete their own university
def test_delete_is_admin_only(client, issuer, world):
    res = client.request(
        "DELETE",
        f"/admin/orgs/{world.doomed}",
        json={"confirmName": world.doomed_name},
        headers=issuer.auth(
            ORG_ADMIN,
            claims={
                "email": email_for(ORG_ADMIN),
                "amr": [{"method": "password", "timestamp": int(time.time())}],
            },
        ),
    )
    assert error_of(res) == (403, "FORBIDDEN")
    assert world.count("organizations", "id = %s", [world.doomed]) == 1


# --- Database guards ---


# The function itself refuses a non-admin actor and the internal org,
# whoever calls it
def test_function_rechecks_actor_and_org(api, world):
    sql = "select app_private.delete_org(%s, %s)"
    assert error_code(api, sql, [world.doomed, ORG_ADMIN]) == "DU004"
    assert error_code(api, sql, [INTERNAL_ORG, ADMIN_ID]) == "DU002"
    assert error_code(api, sql, [MISSING, ADMIN_ID]) == "DU003"


# The API may add audit rows but never change or remove them
def test_audit_events_are_append_only(api):
    api.execute(
        "insert into audit_events (action, target_type)"
        " values ('test.append', 'test')"
    )
    for sql in (
        "update audit_events set action = 'test.changed'",
        "delete from audit_events",
    ):
        assert error_code(api, sql) == "42501"  # insufficient_privilege
