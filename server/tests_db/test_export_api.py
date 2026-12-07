# Author:      Wajid Ali Saleem Chaudhry
# Description: API tests for the personal data export (H1) against the
#              local Supabase stack — every section filled from real
#              play, nothing of anyone else's, the download headers and
#              the rate limit.

import base64
import json

import pytest
from fastapi.testclient import TestClient

from app.api.ratelimit import DATA_EXPORTS, RateLimiter
from app.db.pool import create_pool
from app.main import create_app
from tests.helpers import TestIssuer
from tests.images import make_image
from tests_db.helpers import API_URL, email_for

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
NORTHFIELD = "00000000-0000-4000-8000-000000000002"
NORTHFIELD_CODE = "NRTHFD26"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
ACTION_ID = "33333333-3333-4333-8333-000000000001"

ME = "dddddddd-dddd-4ddd-8ddd-000000000001"
OTHER = "dddddddd-dddd-4ddd-8ddd-000000000002"

PNG = make_image("PNG")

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


# The app under test, rate limits off
@pytest.fixture(scope="module")
def client(pool, issuer):
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client


# Calls the API as user_id: call("POST", "/sessions", {...})
def caller(client, issuer, user_id):
    headers = issuer.auth(user_id, claims={"email": email_for(user_id)})

    # METHOD path with an optional JSON body; fails on any error
    def call(method, path, body=None):
        res = client.request(method, path, json=body, headers=headers)
        assert res.status_code < 400, res.text
        return res

    return call


# The seed case's correct answer
def correct_category(conn) -> str:
    return conn.execute(
        "select correct_category_id::text id from cases where id = %s",
        [PUBLIC_CASE_ID],
    ).fetchone()["id"]


# Play the public case through the API: one move, a note, a question
# and a correct answer. Returns the session id.
def play(call, conn, note: str, question: str) -> str:
    session = call("POST", "/sessions", {"caseId": PUBLIC_CASE_ID}).json()
    sid = session["id"]
    call("POST", f"/sessions/{sid}/actions", {"actionId": ACTION_ID})
    call("POST", f"/sessions/{sid}/notes", {"body": note})
    call("POST", f"/sessions/{sid}/questions", {"body": question})
    call(
        "POST",
        f"/sessions/{sid}/submission",
        {
            "hypothesisCategoryId": correct_category(conn),
            "confidence": "certain",
        },
    )
    return sid


# A draft case written by author_id, with author_id's attested submit
def authored_case(committed, author_id: str) -> str:
    case_id = committed.case(
        "insert into cases (organization_id, created_by, title, summary,"
        " difficulty, patient_name, patient_age, patient_sex,"
        " discipline_id)"
        " select organization_id, %s, 'Export test case', summary,"
        " difficulty, patient_name, patient_age, patient_sex,"
        " discipline_id from cases where id = %s returning id",
        [author_id, PUBLIC_CASE_ID],
    )
    committed.conn.execute(
        "insert into case_status_changes (case_id, from_status,"
        " to_status, changed_by, note, attested_no_phi)"
        " values (%s, 'draft', 'in_review', %s, 'ready', true)",
        [case_id, author_id],
    )
    return str(case_id)


# --- GET /me/export ---


# Every section is filled from what the user really did, and arrives
# as a dated JSON download
def test_export_holds_everything_about_the_user(client, issuer, committed):
    committed.account(ME)
    me = caller(client, issuer, ME)
    me("PATCH", "/me", {"displayName": "Ezra Export"})
    me("PATCH", "/me/pronouns", {"pronouns": "they/them"})
    uploaded = client.put(
        "/me/avatar",
        content=PNG,
        headers=issuer.auth(ME) | {"Content-Type": "image/png"},
    )
    assert uploaded.status_code == 200
    sid = play(me, committed.conn, "Check his new pills", "Any rash?")
    me("POST", "/me/org", {"code": NORTHFIELD_CODE})
    me("DELETE", "/me/org")
    case_id = authored_case(committed, ME)

    res = me("GET", "/me/export")
    assert res.headers["content-type"] == "application/json"
    assert res.headers["content-disposition"].startswith(
        'attachment; filename="diagnosis-unknown-data-'
    )
    assert res.headers["cache-control"] == "no-store"
    data = res.json()

    assert (data["format"], data["version"]) == (
        "diagnosis-unknown-export",
        4,
    )
    assert data["about"]
    profile = data["profile"]
    assert profile["email"] == email_for(ME)
    assert profile["displayName"] == "Ezra Export"
    assert profile["pronouns"] == "they/them"
    assert profile["organization"] is None
    assert profile["settings"] == {"ecgEnabled": True, "font": "classic"}
    # The export holds the re-encoded picture that is stored and served
    stored = me("GET", "/me/avatar").content
    assert base64.b64decode(data["avatar"]["dataBase64"]) == stored
    assert data["avatar"]["contentType"] == "image/webp"

    [session] = data["sessions"]
    assert session["id"] == sid
    assert session["case"]["id"] == PUBLIC_CASE_ID
    assert session["status"] == "submitted"
    assert [a["label"] for a in session["actions"]] == ["Review blood results"]
    assert session["submission"]["isCorrect"] is True
    assert session["submission"]["confidence"] == "certain"
    assert [n["body"] for n in session["notes"]] == ["Check his new pills"]
    assert [q["body"] for q in session["questions"]] == ["Any rash?"]

    reasons = [(r["reason"], r["changedBySelf"]) for r in data["roleChanges"]]
    assert reasons == [("join", True), ("leave", True)]
    assert data["roleChanges"][0]["toOrganization"]["id"] == NORTHFIELD

    [change] = data["caseStatusChanges"]
    assert change["case"] == {"id": case_id, "title": "Export test case"}
    assert change["attestedNoPatientInfo"] is True
    assert change["note"] == "ready"
    assert [c["id"] for c in data["authoredCases"]] == [case_id]


# A new user gets empty lists and no picture, not an error
def test_export_of_a_new_user_is_empty(client, issuer, committed):
    committed.account(ME)
    data = caller(client, issuer, ME)("GET", "/me/export").json()
    assert data["avatar"] is None
    assert data["sessions"] == []
    assert data["roleChanges"] == []
    assert data["caseStatusChanges"] == []
    assert data["authoredCases"] == []
    assert data["caseReports"] == []


# Nothing belonging to another player appears, and an admin who moved
# the user is not named
def test_export_holds_nothing_of_anyone_else(client, issuer, committed):
    committed.account(ME)
    committed.account(OTHER)
    other = caller(client, issuer, OTHER)
    play(other, committed.conn, "OTHER-SECRET-NOTE", "OTHER-QUESTION?")
    authored_case(committed, OTHER)
    committed.conn.execute(
        "insert into role_changes (user_id, changed_by, from_role,"
        " to_role, from_org_id, to_org_id, reason)"
        " values (%s, %s, 'player', 'player', null, %s, 'assign')",
        [ME, ADMIN_ID, NORTHFIELD],
    )

    res = caller(client, issuer, ME)("GET", "/me/export")
    data = res.json()
    assert data["sessions"] == []
    assert data["caseStatusChanges"] == []
    assert data["authoredCases"] == []
    assert [r["changedBySelf"] for r in data["roleChanges"]] == [False]
    text = json.dumps(data)
    for leaked in (OTHER, "OTHER-SECRET-NOTE", ADMIN_ID, "admin@example"):
        assert leaked not in text


# Signed-out callers get nothing
def test_export_needs_a_sign_in(client):
    res = client.get("/me/export")
    assert res.status_code == 401


# Each export reads every table, so a user gets 5 an hour
def test_export_is_rate_limited(pool, issuer, committed):
    committed.account(ME)
    # Frozen clock: the window can't roll over partway through
    limiter = RateLimiter(clock=lambda: 0.0)
    app = create_app(pool, issuer.verifier, limiter=limiter)
    with TestClient(app) as limited:
        auth = issuer.auth(ME)
        codes = [
            limited.get("/me/export", headers=auth).status_code
            for _ in range(DATA_EXPORTS.max + 1)
        ]
    assert codes == [200] * DATA_EXPORTS.max + [429]
