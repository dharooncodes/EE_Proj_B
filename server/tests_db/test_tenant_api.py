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
PUBLIC_ACTION = "33333333-3333-4333-8333-000000000003"  # its ECG
MISSING = "00000000-0000-4000-8000-0000000000ff"

# This file's accounts
STUDENT = "cccccccc-cccc-4ccc-8ccc-000000000001"  # doomed org player
WRITER = "cccccccc-cccc-4ccc-8ccc-000000000002"  # doomed org author
ORG_ADMIN = "cccccccc-cccc-4ccc-8ccc-000000000003"  # doomed org admin
KEPT_STUDENT = "cccccccc-cccc-4ccc-8ccc-000000000004"  # other org
FORMER = "cccccccc-cccc-4ccc-8ccc-000000000005"  # left the doomed org
MOVER = "cccccccc-cccc-4ccc-8ccc-000000000006"  # kept, then doomed
UNDATED = "cccccccc-cccc-4ccc-8ccc-000000000007"  # no join on record
USERS = [STUDENT, WRITER, ORG_ADMIN, KEPT_STUDENT, FORMER, MOVER, UNDATED]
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


# A failed attempt from `days_ago`, with a note; returns its id
def past_attempt(
    conn, user_id: str, case_id: str, days_ago: int, note: str, number=1
) -> str:
    session_id = conn.execute(
        "insert into player_sessions (user_id, case_id, moves_remaining,"
        " starting_points, points_remaining, attempt, status, started_at,"
        " completed_at) values (%s, %s, 10, 1000, 1000, %s, 'failed',"
        " now() - make_interval(days => %s),"
        " now() - make_interval(days => %s)) returning id::text as id",
        [user_id, case_id, number, days_ago, days_ago],
    ).fetchone()["id"]
    conn.execute(
        "insert into session_notes (session_id, body) values (%s, %s)",
        [session_id, note],
    )
    return session_id


# Record user_id moving between orgs (None = no org) `days_ago`
def moved(conn, user_id: str, from_org, to_org, days_ago: int = 0):
    conn.execute(
        "insert into role_changes (user_id, changed_by, from_role, to_role,"
        " from_org_id, to_org_id, reason, changed_at) values (%s, %s,"
        " 'player', 'player', %s, %s, %s,"
        " now() - make_interval(days => %s))",
        [
            user_id,
            user_id,
            from_org,
            to_org,
            "join" if to_org else "leave",
            days_ago,
        ],
    )


# Two universities: "doomed" with three members, a public case they
# wrote and attempts on it, and "kept" with a student of its own.
# FORMER joined and left doomed, so only role history points at it.
class World:
    # Build it all through an autocommit superuser connection
    def __init__(self, conn):
        self.conn = conn
        self.cases: list[str] = []  # every case made here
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
        moved(conn, STUDENT, None, self.doomed)
        moved(conn, FORMER, None, self.doomed, 2)
        moved(conn, FORMER, self.doomed, None, 1)
        self.case = self.add_case(self.doomed, WRITER, "Doomed case")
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

    # A copy of the seed's public case, published by an org; its id
    def add_case(
        self, org_id: str, author: str, title: str, visibility="public"
    ) -> str:
        case_id = self.conn.execute(
            "insert into cases (organization_id, created_by, title,"
            " summary, difficulty, status, visibility, correct_category_id,"
            " patient_name, patient_age, patient_sex, discipline_id)"
            " select %s, %s, %s, summary, difficulty,"
            " 'published', %s, correct_category_id, patient_name,"
            " patient_age, patient_sex, discipline_id"
            " from cases where id = %s returning id::text as id",
            [org_id, author, title, visibility, PUBLIC_CASE_ID],
        ).fetchone()["id"]
        self.cases.append(case_id)
        return case_id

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
        # Reports outlive their reporter, so before the accounts
        conn.execute(
            "delete from case_reports where reporter_id = any(%s::uuid[])",
            [USERS],
        )
        conn.execute(
            "delete from player_sessions where user_id = any(%s::uuid[])"
            " or case_id = any(%s::uuid[])",
            [USERS, self.cases],
        )
        conn.execute(
            "delete from cases where id = any(%s::uuid[])", [self.cases]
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
    assert case["clinicalReviewedVersion"] is None
    assert case["contentVersion"] == 1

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


# The doomed university's export, as an internal admin gets it
def export(client, issuer, world) -> dict:
    res = client.get(
        f"/admin/orgs/{world.doomed}/export", headers=admin_auth(issuer)
    )
    assert res.status_code == 200, res.text
    return res.json()


# A member's attempts count only while they belonged to the university:
# not as a public player, at another university or between two stays
def test_export_keeps_to_the_time_as_a_member(client, issuer, world):
    conn = world.conn
    make_account(conn, MOVER, org_id=world.doomed)
    rival_case = world.add_case(
        world.kept, KEPT_STUDENT, "RIVAL-PRIVATE", visibility="org"
    )
    past_attempt(conn, MOVER, PUBLIC_CASE_ID, 20, "BEFORE-ANY")
    moved(conn, MOVER, None, world.kept, 18)
    rival = past_attempt(conn, MOVER, rival_case, 16, "AT-RIVAL")
    conn.execute(
        "insert into submissions (session_id, hypothesis_category_id,"
        " confidence_level, is_correct, score_delta)"
        " select %s, correct_category_id, 'certain', true, 900"
        " from cases where id = %s",
        [rival, rival_case],
    )
    moved(conn, MOVER, world.kept, None, 14)
    past_attempt(conn, MOVER, world.case, 13, "BEFORE-JOIN")
    moved(conn, MOVER, None, world.doomed, 12)
    first = past_attempt(conn, MOVER, PUBLIC_CASE_ID, 10, "STAY-1", 2)
    moved(conn, MOVER, world.doomed, None, 8)
    past_attempt(conn, MOVER, PUBLIC_CASE_ID, 6, "BETWEEN-STAYS", 3)
    moved(conn, MOVER, None, world.doomed, 4)
    second = past_attempt(conn, MOVER, world.case, 2, "STAY-2", 2)

    data = export(client, issuer, world)
    mine = {a["id"] for a in data["attempts"] if a["userId"] == MOVER}
    assert mine == {first, second}
    text = json.dumps(data)
    for left_out in (
        "BEFORE-ANY",
        "RIVAL-PRIVATE",
        "AT-RIVAL",
        "BEFORE-JOIN",
        "BETWEEN-STAYS",
    ):
        assert left_out not in text
    # KEPT_STUDENT's play, and MOVER's from before they joined
    [plays] = data["outsidePlays"]
    assert (plays["attempts"], plays["players"]) == (2, 2)


# Whatever the join dates say, another university's org-only case is
# left out; one it has withdrawn is there without its draft text
@pytest.mark.parametrize(
    ("status", "visibility", "included", "named"),
    [
        ("published", "public", True, True),
        ("draft", "public", True, False),
        ("published", "org", False, False),
        ("draft", "org", False, False),
    ],
)
def test_export_other_university_cases(
    client, issuer, world, status, visibility, included, named
):
    case_id = world.add_case(world.kept, KEPT_STUDENT, "RIVAL-CASE")
    session_id = attempt(world.conn, STUDENT, case_id)
    action = world.conn.execute(
        "insert into investigation_actions (case_id, kind, label, cost,"
        " result_title, result_body, position)"
        " values (%s, 'investigation', 'RIVAL-LABEL', 1, 'R', 'R', 1)"
        " returning id",
        [case_id],
    ).fetchone()["id"]
    world.conn.execute(
        "insert into session_actions (session_id, case_id,"
        " investigation_action_id) values (%s, %s, %s)",
        [session_id, case_id, action],
    )
    world.conn.execute(
        "update cases set status = 'draft', visibility = %s where id = %s",
        [visibility, case_id],
    )
    if status == "published":
        # Past the publishing triggers: only the final state matters
        with world.conn.transaction():
            world.conn.execute("set local session_replication_role = replica")
            world.conn.execute(
                "update cases set status = 'published' where id = %s",
                [case_id],
            )
    data = export(client, issuer, world)
    found = [a for a in data["attempts"] if a["id"] == session_id]
    assert bool(found) is included
    for exported in found:
        [move] = exported["actions"]
        assert exported["case"]["title"] == ("RIVAL-CASE" if named else None)
        assert move["label"] == ("RIVAL-LABEL" if named else None)
    text = json.dumps(data)
    assert ("RIVAL-CASE" in text) is named
    assert ("RIVAL-LABEL" in text) is named


# Members' attempts on the university's own cases are always there, and
# so are those on our own cases, even once unpublished
@pytest.mark.parametrize("owner", ["doomed", "internal"])
@pytest.mark.parametrize("visibility", ["public", "org"])
@pytest.mark.parametrize("status", ["published", "draft"])
def test_export_keeps_own_and_internal_cases(
    client, issuer, world, owner, visibility, status
):
    org_id = world.doomed if owner == "doomed" else INTERNAL_ORG
    case_id = world.add_case(org_id, ADMIN_ID, "KEPT-TITLE", visibility)
    if status == "draft":
        world.conn.execute(
            "update cases set status = 'draft' where id = %s", [case_id]
        )
    session_id = attempt(world.conn, STUDENT, case_id)
    data = export(client, issuer, world)
    [found] = [a for a in data["attempts"] if a["id"] == session_id]
    assert found["case"]["title"] == "KEPT-TITLE"


# Deleting a university keeps the other's record of members who moved
# straight between the two: when they joined, and when they were away
def test_delete_keeps_other_universities_join_dates(client, issuer, world):
    conn = world.conn
    make_account(conn, MOVER, org_id=world.doomed)
    moved(conn, MOVER, None, world.doomed, 12)
    first = past_attempt(conn, MOVER, PUBLIC_CASE_ID, 10, "STAY-1")
    moved(conn, MOVER, world.doomed, world.kept, 8)
    past_attempt(conn, MOVER, PUBLIC_CASE_ID, 6, "WHILE-AWAY", 2)
    moved(conn, MOVER, world.kept, world.doomed, 4)
    second = past_attempt(conn, MOVER, PUBLIC_CASE_ID, 2, "STAY-2", 3)
    before = export(client, issuer, world)

    kept_name = conn.execute(
        "select name from organizations where id = %s", [world.kept]
    ).fetchone()["name"]
    res = delete(client, issuer, world.kept, kept_name)
    assert res.status_code == 200, res.text

    after = export(client, issuer, world)
    for data in (before, after):
        mine = {a["id"] for a in data["attempts"] if a["userId"] == MOVER}
        assert mine == {first, second}
        assert "WHILE-AWAY" not in json.dumps(data)
    joined = [
        next(m["joinedAt"] for m in data["members"] if m["id"] == MOVER)
        for data in (before, after)
    ]
    assert joined[0] is not None
    assert joined[0] == joined[1]


# With no join on record we can't date the membership: the member is
# listed, their attempts are not
def test_export_leaves_out_undated_members_attempts(client, issuer, world):
    make_account(world.conn, UNDATED, org_id=world.doomed)
    past_attempt(world.conn, UNDATED, PUBLIC_CASE_ID, 1, "UNDATED-NOTE")
    data = export(client, issuer, world)
    [member] = [m for m in data["members"] if m["id"] == UNDATED]
    assert member["joinedAt"] is None
    assert UNDATED not in {a["userId"] for a in data["attempts"]}
    assert "UNDATED-NOTE" not in json.dumps(data)


# An attempt comes with its moves, questions and answer
def test_export_attempt_details(client, issuer, world):
    conn = world.conn
    session_id = world.student_public
    conn.execute(
        "insert into session_actions (session_id, case_id,"
        " investigation_action_id) values (%s, %s, %s)",
        [session_id, PUBLIC_CASE_ID, PUBLIC_ACTION],
    )
    conn.execute(
        "insert into session_questions (session_id, body)"
        " values (%s, 'STUDENT-QUESTION')",
        [session_id],
    )
    conn.execute(
        "insert into submissions (session_id, hypothesis_category_id,"
        " confidence_level, is_correct, score_delta)"
        " select %s, correct_category_id, 'certain', true, 700"
        " from cases where id = %s",
        [session_id, PUBLIC_CASE_ID],
    )
    data = export(client, issuer, world)
    [found] = [a for a in data["attempts"] if a["id"] == session_id]
    assert [a["kind"] for a in found["actions"]] == ["investigation"]
    assert [q["body"] for q in found["questions"]] == ["STUDENT-QUESTION"]
    assert found["submission"]["scoreDelta"] == 700


# Cases carry their approval and problem reports. Reporters, internal
# reviewers and authors who left are never identified.
def test_export_case_records(client, issuer, world):
    conn = world.conn
    # Past the consent trigger, which wants a case in review
    with conn.transaction():
        conn.execute("set local session_replication_role = replica")
        conn.execute(
            "update cases set public_consent_at = '2026-12-01T09:00:00Z'"
            " where id = %s",
            [world.case],
        )
    conn.execute(
        "insert into case_reports (case_id, case_version, reporter_id,"
        " category, details, status, resolution_note, resolved_by,"
        " resolved_at) values (%s, 1, %s, 'wording', 'A typo', 'resolved',"
        " 'Fixed it', %s, now())",
        [world.case, KEPT_STUDENT, ADMIN_ID],
    )
    conn.execute(
        "insert into case_reports (case_id, case_version, reporter_id,"
        " category, details) values (%s, 1, %s, 'other', 'NOT-THEIRS')",
        [PUBLIC_CASE_ID, KEPT_STUDENT],
    )
    for user_id in (WRITER, ADMIN_ID):
        conn.execute(
            "insert into case_status_changes (case_id, changed_by,"
            " from_status, to_status, attested_no_phi)"
            " values (%s, %s, 'draft', 'in_review', true)",
            [world.case, user_id],
        )
    old_case = world.add_case(world.doomed, FORMER, "By a former member")

    data = export(client, issuer, world)
    cases = {c["id"]: c for c in data["cases"]}
    case = cases[world.case]
    assert case["publicConsentAt"].startswith("2026-12-01T09:00:00")
    [report] = case["reports"]
    assert report["details"] == "A typo"
    assert report["resolutionNote"] == "Fixed it"
    assert {c["changedBy"] for c in case["statusChanges"]} == {WRITER, None}
    assert cases[old_case]["createdBy"] is None
    assert cases[old_case]["reports"] == []
    text = json.dumps(data)
    for hidden in (KEPT_STUDENT, ADMIN_ID, FORMER, "NOT-THEIRS"):
        assert hidden not in text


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


# An old sign-in must type the password again, and nothing is logged
def test_export_needs_a_recent_password(client, issuer, world):
    res = client.get(
        f"/admin/orgs/{world.doomed}/export", headers=admin_auth(issuer, 601)
    )
    assert error_of(res) == (403, "REAUTH_REQUIRED")
    logged = "action = 'org.export' and target_id = %s"
    assert world.count("audit_events", logged, [world.doomed]) == 0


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
