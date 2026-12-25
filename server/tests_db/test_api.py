# Author:      Wajid Ali Saleem Chaudhry
# Description: Player API integration tests against the local Supabase
#              stack — profiles, case visibility (S7), own-sessions-
#              only (S6), no answer leaks (S8), server-side scoring and
#              row locking under concurrent requests (S10, S11).

import json
import os
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor

import httpx2
import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.auth.tokens import TokenVerifier
from app.config import load_settings
from app.db.pool import create_pool
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from app.services.play import ARIA_STUB_ANSWER, MAX_NOTES_PER_SESSION
from tests.helpers import TestIssuer
from tests_db.helpers import ADMIN_URL, API_URL, require_local_api

TERMS = TERMS_VERSION  # current terms, sent by sign-up

SUPABASE_URL = require_local_api(
    "SUPABASE_URL",
    os.environ.get("SUPABASE_URL", "http://127.0.0.1:54321"),
)

# Cloudflare's dummy token, accepted by the test secret in config.toml
TURNSTILE_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX"

# --- Fixtures data ---

# Seed content (supabase/seed.sql)
NORTHFIELD_ORG_ID = "00000000-0000-4000-8000-000000000002"
SEED_PLAYER_ID = "11111111-1111-4111-8111-000000000003"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"  # medium
ORG_CASE_ID = "22222222-2222-4222-8222-000000000002"  # Northfield, easy
BLOODS_ID = "33333333-3333-4333-8333-000000000001"
ECG_ID = "33333333-3333-4333-8333-000000000003"
HINT_ID = "33333333-3333-4333-8333-000000000006"
ORG_CASE_ACTION_ID = "33333333-3333-4333-8333-000000000011"

# Accounts created for this file only, so it never touches seed rows
ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"  # player, no org
BOB = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002"  # player, no org
STUDENT = "aaaaaaaa-aaaa-4aaa-8aaa-000000000003"  # Northfield
NEWCOMER = "aaaaaaaa-aaaa-4aaa-8aaa-000000000004"  # no profile yet
TEST_USERS = [ALICE, BOB, STUDENT, NEWCOMER]

# --- Setup ---


# Superuser connection that commits each statement (for setup)
@pytest.fixture(scope="module")
def admin():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Remove this file's accounts; cascades to profiles and sessions
def remove_test_users(admin):
    admin.execute("delete from auth.users where id = any(%s)", [TEST_USERS])


# This file's four accounts, created once and removed at the end
@pytest.fixture(scope="module", autouse=True)
def test_accounts(admin):
    remove_test_users(admin)
    admin.execute(
        """
        insert into auth.users (id, aud, role, email)
        select id, 'authenticated', 'authenticated',
               'api-test-' || ord || '@example.com'
          from unnest(%s::uuid[]) with ordinality as u (id, ord)
        """,
        [TEST_USERS],
    )
    admin.execute(
        """
        insert into users (
          id, organization_id, role, email, accepted_terms_at,
          terms_version, age_confirmed_at, confirmed_min_age
        )
        select p.id, p.org_id, 'player', a.email, now(), %s, now(), 18
          from (values (%s::uuid, null::uuid), (%s, null), (%s, %s))
               as p (id, org_id)
          join auth.users a on a.id = p.id
        """,
        [TERMS, ALICE, BOB, STUDENT, NORTHFIELD_ORG_ID],
    )
    yield
    remove_test_users(admin)


# POST /me as user_id with an email in the token, as Supabase sends it
@pytest.fixture
def sign_up(client, issuer):
    # Post body to /me as user_id
    def post(user_id, body):
        headers = issuer.auth(
            user_id, claims={"email": f"{user_id}@example.test"}
        )
        return client.post("/me", json=body, headers=headers)

    return post


# Every test starts with no attempts on record
@pytest.fixture(autouse=True)
def no_sessions(admin):
    admin.execute(
        "delete from player_sessions where user_id = any(%s)", [TEST_USERS]
    )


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


# Category slug -> id
@pytest.fixture(scope="module")
def categories(admin):
    rows = admin.execute("select slug, id::text from hypothesis_categories")
    return {row["slug"]: row["id"] for row in rows}


# --- Helpers ---


# Calls the API as one user, each request with a fresh token
class As:
    # Remember who is calling
    def __init__(self, client, issuer, user_id):
        self.client = client
        self.issuer = issuer
        self.user_id = user_id

    # GET path as this user
    def get(self, path):
        return self.client.get(path, headers=self.issuer.auth(self.user_id))

    # POST body to path as this user
    def post(self, path, body=None):
        return self.client.post(
            path, json=body, headers=self.issuer.auth(self.user_id)
        )

    # PUT body to path as this user
    def put(self, path, body=None):
        return self.client.put(
            path, json=body, headers=self.issuer.auth(self.user_id)
        )

    # DELETE path as this user
    def delete(self, path):
        return self.client.delete(path, headers=self.issuer.auth(self.user_id))


# as_(ALICE).get("/cases")
@pytest.fixture
def as_(client, issuer):
    return lambda user_id: As(client, issuer, user_id)


# Start (or resume) user_id's attempt at a case; returns the session
@pytest.fixture
def start(as_):
    # Start the attempt and check it worked
    def start(user_id, case_id=PUBLIC_CASE_ID):
        res = as_(user_id).post("/sessions", {"caseId": case_id})
        assert res.status_code in (200, 201), res.text
        return res.json()

    return start


# Submit a diagnosis by category slug
@pytest.fixture
def submit(as_, categories):
    # POST the submission for this session
    def submit(user_id, session_id, slug, confidence):
        return as_(user_id).post(
            f"/sessions/{session_id}/submission",
            {
                "hypothesisCategoryId": categories[slug],
                "confidence": confidence,
            },
        )

    return submit


# (status, error code) of a response
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# --- Profiles (S3, S4) ---


# Nothing works before the profile exists
def test_needs_profile(as_):
    assert error_of(as_(NEWCOMER).get("/cases")) == (403, "PROFILE_REQUIRED")


# Sign-up creates a player with no org, whatever the body asks for
def test_create_profile_is_always_player(as_, sign_up, admin):
    res = sign_up(
        NEWCOMER,
        {
            "acceptedTerms": True,
            "termsVersion": TERMS,
            "confirmedMinAge": 18,
            "role": "admin",
            "organizationId": NORTHFIELD_ORG_ID,
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert (body["id"], body["role"], body["organizationId"]) == (
        NEWCOMER,
        "player",
        None,
    )
    assert body["acceptedTermsAt"]

    again = sign_up(
        NEWCOMER,
        {"acceptedTerms": True, "termsVersion": TERMS, "confirmedMinAge": 18},
    )
    assert again.status_code == 200
    assert as_(NEWCOMER).get("/me").json()["role"] == "player"

    admin.execute("delete from users where id = %s", [NEWCOMER])


# The terms must be accepted
def test_profile_needs_terms(sign_up):
    res = sign_up(
        NEWCOMER,
        {"acceptedTerms": False, "termsVersion": TERMS, "confirmedMinAge": 18},
    )
    assert error_of(res) == (400, "INVALID_INPUT")


# The age gate (C2): the minimum age must be confirmed, at least the
# server's (18 locally); a refusal creates no profile
@pytest.mark.parametrize(
    ("body", "expected"),
    [
        ({"acceptedTerms": True}, (400, "INVALID_INPUT")),
        (
            {
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 12,
            },
            (400, "INVALID_INPUT"),
        ),
        (
            {
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 13,
            },
            (403, "AGE_REQUIREMENT"),
        ),
        (
            {
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 17,
            },
            (403, "AGE_REQUIREMENT"),
        ),
    ],
)
def test_profile_needs_age(sign_up, admin, body, expected):
    assert error_of(sign_up(NEWCOMER, body)) == expected
    row = admin.execute("select 1 from users where id = %s", [NEWCOMER])
    assert row.fetchone() is None


# The confirmation and the minimum shown are stored, never a birth date
def test_profile_stores_age_confirmation(sign_up, admin):
    res = sign_up(
        NEWCOMER,
        {"acceptedTerms": True, "termsVersion": TERMS, "confirmedMinAge": 18},
    )
    assert res.status_code == 201
    row = admin.execute(
        "select confirmed_min_age, age_confirmed_at is not null as at"
        " from users where id = %s",
        [NEWCOMER],
    ).fetchone()
    assert row == {"confirmed_min_age": 18, "at": True}
    admin.execute("delete from users where id = %s", [NEWCOMER])


# Sign-up must name the current terms version (C1); it is stored and
# shown on the profile
def test_profile_records_terms_version(sign_up, admin):
    stale = {
        "acceptedTerms": True,
        "termsVersion": "2026-01-01",
        "confirmedMinAge": 18,
    }
    assert error_of(sign_up(NEWCOMER, stale)) == (409, "TERMS_CHANGED")
    current = stale | {"termsVersion": TERMS}
    res = sign_up(NEWCOMER, current)
    assert res.status_code == 201
    assert res.json()["termsVersion"] == TERMS
    admin.execute("delete from users where id = %s", [NEWCOMER])


# A token for a deleted account cannot create a profile (S21)
def test_profile_for_missing_account(sign_up):
    ghost = "aaaaaaaa-aaaa-4aaa-8aaa-0000000000ff"
    res = sign_up(
        ghost,
        {"acceptedTerms": True, "termsVersion": TERMS, "confirmedMinAge": 18},
    )
    assert res.status_code == 401
    assert res.json()["error"] == {
        "code": "ACCOUNT_DELETED",
        "message": "This account has been deleted",
    }


# The profile keeps the login's email; a repeat call refreshes it
def test_profile_email_from_token(client, issuer, admin):
    # POST /me as the newcomer with this email in the token
    def post(email):
        return client.post(
            "/me",
            json={
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 18,
            },
            headers=issuer.auth(NEWCOMER, claims={"email": email}),
        )

    assert post("first@example.com").status_code == 201
    assert post("changed@example.com").status_code == 200
    row = admin.execute(
        "select email from users where id = %s", [NEWCOMER]
    ).fetchone()
    admin.execute("delete from users where id = %s", [NEWCOMER])
    assert row["email"] == "changed@example.com"


# Any request with a changed login email updates the stored copy
def test_email_refreshed_on_request(client, issuer, admin):
    headers = issuer.auth(ALICE, claims={"email": "alice-new@example.com"})
    assert client.get("/cases", headers=headers).status_code == 200
    row = admin.execute(
        "select email from users where id = %s", [ALICE]
    ).fetchone()
    admin.execute(
        "update users set email = 'api-test-1@example.com' where id = %s",
        [ALICE],
    )
    assert row["email"] == "alice-new@example.com"


# A token without an email cannot create a profile
def test_profile_needs_token_email(client, issuer):
    res = client.post(
        "/me",
        json={
            "acceptedTerms": True,
            "termsVersion": TERMS,
            "confirmedMinAge": 18,
        },
        headers=issuer.auth(NEWCOMER, claims={"email": None}),
    )
    assert error_of(res) == (401, "UNAUTHENTICATED")


# The role comes from our table, not the token
def test_role_from_table_not_token(client, issuer):
    headers = issuer.auth(ALICE, claims={"user_metadata": {"role": "admin"}})
    assert client.get("/me", headers=headers).json()["role"] == "player"


# --- Case visibility (S7) and answer secrecy (S8) ---


# Outsiders see only the public library
def test_outsider_sees_public_only(as_):
    ids = [c["id"] for c in as_(ALICE).get("/cases").json()]
    assert ids == [PUBLIC_CASE_ID]


# Org members also see their org's cases
def test_member_sees_org_cases(as_):
    ids = {c["id"] for c in as_(STUDENT).get("/cases").json()}
    assert ids == {PUBLIC_CASE_ID, ORG_CASE_ID}


# Another org's case is a 404, identical to a missing one
def test_hidden_case_is_404(as_):
    missing = "22222222-2222-4222-8222-0000000000ff"
    hidden = as_(ALICE).get(f"/cases/{ORG_CASE_ID}")
    absent = as_(ALICE).get(f"/cases/{missing}")
    assert hidden.status_code == 404
    assert hidden.json() == absent.json()

    play = as_(ALICE).post("/sessions", {"caseId": ORG_CASE_ID})
    assert play.status_code == 404


# Org members can open and play their org's case
def test_member_plays_org_case(as_, start):
    assert as_(STUDENT).get(f"/cases/{ORG_CASE_ID}").status_code == 200
    assert start(STUDENT, ORG_CASE_ID)["startingPoints"] == 500  # easy


# The briefing has no answer and no locked results
def test_briefing_has_no_answer(as_, categories):
    res = as_(ALICE).get(f"/cases/{PUBLIC_CASE_ID}")
    body = res.json()
    assert res.status_code == 200
    assert len(body["actions"]) == 6
    assert body["actions"][0] == {
        "id": BLOODS_ID,
        "kind": "investigation",
        "label": "Review blood results",
        "cost": 1,
    }
    assert categories["adverse-drug-reaction"] not in res.text
    assert "correctCategory" not in res.text
    assert "Potassium 5.9" not in res.text
    names = [s["name"] for s in body["symptoms"]]
    assert "Bradycardia (HR 48)" not in names


# Case cards name their discipline
def test_case_has_discipline(as_):
    [case] = as_(ALICE).get("/cases").json()
    assert "category" not in case
    assert case["discipline"] == {
        "slug": "internal-medicine",
        "name": "Internal Medicine",
    }


# Case count per discipline for a player (only non-zero ones)
def counts_for(as_, user_id):
    res = as_(user_id).get("/disciplines")
    assert res.status_code == 200
    body = res.json()
    assert len(body) == 40
    assert body[0]["name"] == "Internal Medicine"  # grid order
    return {d["slug"]: d["caseCount"] for d in body if d["caseCount"]}


# Counts include only cases the player may see (S7)
def test_discipline_counts(as_):
    assert counts_for(as_, ALICE) == {"internal-medicine": 1}
    assert counts_for(as_, STUDENT) == {
        "internal-medicine": 1,
        "geriatrics": 1,
    }


# Solved counts are per player and only count correct diagnoses
def test_discipline_solved_counts(as_, start, submit):
    # Solved count per discipline for a player (only non-zero ones)
    def solved(user_id):
        body = as_(user_id).get("/disciplines").json()
        return {d["slug"]: d["solvedCount"] for d in body if d["solvedCount"]}

    assert solved(ALICE) == {}
    miss = start(ALICE)
    submit(ALICE, miss["id"], "infection", "unsure")
    assert solved(ALICE) == {}
    retry = start(ALICE)
    submit(ALICE, retry["id"], "adverse-drug-reaction", "unsure")
    assert solved(ALICE) == {"internal-medicine": 1}
    assert solved(BOB) == {}


# One discipline's cases; another org's case stays hidden
def test_cases_by_discipline(as_):
    path = "/cases?discipline=geriatrics"
    assert as_(ALICE).get(path).json() == []
    ids = [c["id"] for c in as_(STUDENT).get(path).json()]
    assert ids == [ORG_CASE_ID]


# An unknown discipline is an empty list, not an error
def test_unknown_discipline(as_):
    res = as_(STUDENT).get("/cases?discipline=no-such-thing")
    assert (res.status_code, res.json()) == (200, [])


# NUL can't be stored or compared in Postgres: a plain 400, not a 500
def test_nul_is_refused(as_, start):
    path = f"/sessions/{start(ALICE)['id']}"
    replies = [
        as_(ALICE).get("/cases?discipline=a%00b"),
        as_(ALICE).post(f"{path}/notes", {"body": "a\x00b"}),
        as_(ALICE).post(f"{path}/questions", {"body": "a\x00b"}),
    ]
    for res in replies:
        assert res.status_code == 400, res.text
        assert res.json()["error"]["code"] == "INVALID_INPUT"


# The disciplines list needs a login like everything else
def test_disciplines_need_login(client):
    assert client.get("/disciplines").status_code == 401


# The answer options are listed
def test_lists_categories(as_):
    assert len(as_(ALICE).get("/hypothesis-categories").json()) == 8


# --- Own sessions only (S6) ---


# One player cannot read or change another's session
def test_sessions_are_private(as_, start, submit):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    missing = as_(BOB).get("/sessions/aaaaaaaa-aaaa-4aaa-8aaa-0000000000ee")
    note = as_(ALICE).post(f"{path}/notes", {"body": "Alice's"}).json()

    read = as_(BOB).get(path)
    assert read.status_code == 404
    assert read.json() == missing.json()

    bob = as_(BOB)
    writes = [
        bob.post(f"{path}/actions", {"actionId": ECG_ID}),
        bob.post(f"{path}/questions", {"body": "Fever?"}),
        bob.post(f"{path}/notes", {"body": "mine now"}),
        bob.put(f"{path}/notes/{note['id']}", {"body": "mine now"}),
        bob.delete(f"{path}/notes/{note['id']}"),
        submit(BOB, session["id"], "adverse-drug-reaction", "certain"),
        bob.post(f"{path}/reveal"),
    ]
    assert [res.status_code for res in writes] == [404] * 7

    # Nothing Bob tried changed Alice's attempt
    after = as_(ALICE).get(path).json()
    assert after["movesRemaining"] == 10
    assert after["pointsRemaining"] == 1000
    assert after["status"] == "in_progress"
    assert after["actions"] == after["questions"] == []
    assert [n["body"] for n in after["notes"]] == ["Alice's"]
    assert after["submission"] is None


# The attempt list holds only the caller's own sessions, newest first
def test_lists_own_sessions(as_, start):
    assert as_(ALICE).get("/sessions").json() == []
    session = start(ALICE)

    listed = as_(ALICE).get("/sessions")
    assert listed.status_code == 200
    [row] = listed.json()
    assert row["id"] == session["id"]
    assert (row["caseId"], row["attempt"]) == (PUBLIC_CASE_ID, 1)
    assert (row["status"], row["movesRemaining"]) == ("in_progress", 10)
    assert row["caseTitle"] == "The Man Who Couldn't Stop Coughing"
    assert (row["isCorrect"], row["score"], row["revealedAt"]) == (
        None,
        None,
        None,
    )
    assert "actions" not in row  # a summary, not the full view
    assert as_(BOB).get("/sessions").json() == []


# Each attempt's outcome, and only the latest can be retried/revealed
def test_session_list_outcomes(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "infection", "unsure")
    [missed] = as_(ALICE).get("/sessions").json()
    assert (missed["isCorrect"], missed["score"]) == (False, 0)
    assert (missed["canRetry"], missed["canReveal"]) == (True, True)

    retry = start(ALICE)
    submit(ALICE, retry["id"], "adverse-drug-reaction", "unsure")
    latest, oldest = as_(ALICE).get("/sessions").json()
    assert (latest["attempt"], latest["isCorrect"]) == (2, True)
    assert latest["score"] > 0
    # Solved: nothing left to do with either attempt
    assert (latest["canRetry"], latest["canReveal"]) == (False, False)
    assert (oldest["canRetry"], oldest["canReveal"]) == (False, False)


# Leaving the org stops play on its case and hides its clinical content
# (M13); the history list still shows the attempt
def test_play_stops_when_case_hidden(as_, start, submit, admin):
    session = start(STUDENT, ORG_CASE_ID)
    path = f"/sessions/{session['id']}"
    note = as_(STUDENT).post(f"{path}/notes", {"body": "Early"}).json()
    note_path = f"{path}/notes/{note['id']}"
    admin.execute(
        "update users set organization_id = null where id = %s", [STUDENT]
    )
    try:
        student = as_(STUDENT)
        writes = [
            student.post(f"{path}/actions", {"actionId": ORG_CASE_ACTION_ID}),
            student.post(f"{path}/questions", {"body": "Still here?"}),
            student.post(f"{path}/notes", {"body": "Still here?"}),
            student.put(note_path, {"body": "Still here?"}),
            student.delete(note_path),
            submit(STUDENT, session["id"], "infection", "certain"),
        ]
        assert [res.status_code for res in writes] == [404] * 6
        assert student.get(path).status_code == 404
        history = student.get("/sessions").json()
        row = next(s for s in history if s["id"] == session["id"])
        assert row["visible"] is False
    finally:
        admin.execute(
            "update users set organization_id = %s where id = %s",
            [NORTHFIELD_ORG_ID, STUDENT],
        )


# Unpublishing a case (a clinical error, accidental PHI) hides its
# clinical content from players who already played it (M13); the
# attempt stays in their history, unlinked, with no next step
def test_unpublished_case_hides_played_sessions(as_, start, admin):
    session = start(STUDENT, ORG_CASE_ID)
    path = f"/sessions/{session['id']}"
    student = as_(STUDENT)
    assert student.get(path).status_code == 200
    admin.execute(
        "update cases set status = 'draft' where id = %s", [ORG_CASE_ID]
    )
    try:
        assert student.get(path).status_code == 404
        history = student.get("/sessions").json()
        row = next(s for s in history if s["id"] == session["id"])
        assert row["visible"] is False
        steps = (row["canRetry"], row["canReveal"], row["canPractice"])
        assert steps == (False, False, False)
    finally:
        # Republishing needs a review record; restore the seed as it was
        admin.execute("set session_replication_role = replica")
        try:
            admin.execute(
                "update cases set status = 'published' where id = %s",
                [ORG_CASE_ID],
            )
        finally:
            admin.execute("set session_replication_role = default")


# A malformed session id is simply not found
def test_malformed_session_id(as_):
    assert as_(ALICE).get("/sessions/not-a-uuid").status_code == 404


# --- Playing a case (S8, S10, S11) ---


# Starting twice resumes the same attempt
def test_resume_instead_of_restart(as_):
    first = as_(ALICE).post("/sessions", {"caseId": PUBLIC_CASE_ID})
    second = as_(ALICE).post("/sessions", {"caseId": PUBLIC_CASE_ID})
    assert (first.status_code, second.status_code) == (201, 200)
    assert second.json()["id"] == first.json()["id"]
    body = first.json()
    expected = {
        "attempt": 1,
        "movesRemaining": 10,
        "startingPoints": 1000,
        "pointsRemaining": 1000,
        "hintLimit": 1,
        "hintsUsed": 0,
        "canRetry": False,
        "canReveal": False,
        "correctCategory": None,
    }
    assert {key: body[key] for key in expected} == expected


# Moves are spent on the server; numbers sent by the client are ignored
def test_spend_move(as_, start):
    session = start(ALICE)
    res = as_(ALICE).post(
        f"/sessions/{session['id']}/actions",
        {"actionId": ECG_ID, "movesRemaining": 99, "pointsRemaining": 1},
    )
    body = res.json()
    assert res.status_code == 201
    assert (body["movesRemaining"], body["pointsRemaining"]) == (9, 950)
    assert "Bradycardia" in body["actions"][0]["resultBody"]
    assert "Bradycardia (HR 48)" in [s["name"] for s in body["symptoms"]]
    assert "Potassium 5.9" not in res.text

    again = as_(ALICE).post(
        f"/sessions/{session['id']}/actions", {"actionId": ECG_ID}
    )
    assert error_of(again) == (409, "ALREADY_TAKEN")


# A hint is free
def test_free_hint(as_, start):
    session = start(ALICE)
    body = (
        as_(ALICE)
        .post(f"/sessions/{session['id']}/actions", {"actionId": HINT_ID})
        .json()
    )
    assert (body["movesRemaining"], body["pointsRemaining"]) == (10, 1000)
    assert body["hintsUsed"] == 1


# Another case's action is not found in this session's case
def test_other_cases_action(as_, start):
    session = start(STUDENT)
    res = as_(STUDENT).post(
        f"/sessions/{session['id']}/actions",
        {"actionId": ORG_CASE_ACTION_ID},
    )
    assert res.status_code == 404


# ARIA questions are charged and answered by the stub
def test_aria_question(as_, start):
    session = start(ALICE)
    res = as_(ALICE).post(
        f"/sessions/{session['id']}/questions",
        {"body": "  Is he on an ACE inhibitor?  "},
    )
    body = res.json()
    assert res.status_code == 201
    assert body["question"]["body"] == "Is he on an ACE inhibitor?"
    assert body["question"]["answer"] == ARIA_STUB_ANSWER
    assert body["session"]["movesRemaining"] == 8
    assert body["session"]["pointsRemaining"] == 850


# Notes are kept; empty ones are refused
def test_notes(as_, start):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    note = "Timeline: cough began with new tablets"
    assert as_(ALICE).post(f"{path}/notes", {"body": note}).status_code == 201
    notes = as_(ALICE).get(path).json()["notes"]
    assert [n["body"] for n in notes] == [note]
    blank = as_(ALICE).post(f"{path}/notes", {"body": "   "})
    assert blank.status_code == 400


# A session holds at most MAX_NOTES_PER_SESSION notes (M17); deleting
# one makes room again
def test_notes_are_capped_per_session(as_, start, admin):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    admin.execute(
        "insert into session_notes (session_id, body)"
        " select %s, 'n' || g from generate_series(1, %s) g",
        [session["id"], MAX_NOTES_PER_SESSION - 1],
    )
    alice = as_(ALICE)
    last = alice.post(f"{path}/notes", {"body": "Last one"})
    assert last.status_code == 201
    over = alice.post(f"{path}/notes", {"body": "One too many"})
    assert over.status_code == 409
    assert over.json()["error"]["code"] == "NOTE_LIMIT"
    gone = alice.delete(f"{path}/notes/{last.json()['id']}")
    assert gone.status_code == 204
    assert alice.post(f"{path}/notes", {"body": "Room"}).status_code == 201


# A note can be rewritten (stamping updatedAt) and then deleted
def test_edit_and_delete_note(as_, start):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    alice = as_(ALICE)
    created = alice.post(f"{path}/notes", {"body": "First thought"}).json()
    assert created["updatedAt"] is None
    note_path = f"{path}/notes/{created['id']}"

    edited = alice.put(note_path, {"body": "  Second thought  "})
    body = edited.json()
    assert edited.status_code == 200
    assert (body["id"], body["body"]) == (created["id"], "Second thought")
    assert body["createdAt"] == created["createdAt"]
    assert body["updatedAt"] >= body["createdAt"]
    assert alice.get(path).json()["notes"] == [body]

    assert alice.put(note_path, {"body": ""}).status_code == 400
    deleted = alice.delete(note_path)
    assert (deleted.status_code, deleted.content) == (204, b"")
    assert alice.get(path).json()["notes"] == []
    assert error_of(alice.delete(note_path)) == (404, "NOT_FOUND")
    malformed = alice.put(f"{path}/notes/not-a-uuid", {"body": "x"})
    assert malformed.status_code == 404


# Another player's note can't be reached through your own session
def test_note_must_match_session(as_, start):
    alices = start(ALICE)
    note = (
        as_(ALICE)
        .post(f"/sessions/{alices['id']}/notes", {"body": "Mine"})
        .json()
    )
    bobs = start(BOB)
    wrong = f"/sessions/{bobs['id']}/notes/{note['id']}"
    assert as_(BOB).put(wrong, {"body": "Taken"}).status_code == 404
    assert as_(BOB).delete(wrong).status_code == 404
    notes = as_(ALICE).get(f"/sessions/{alices['id']}").json()["notes"]
    assert [n["body"] for n in notes] == ["Mine"]


# A correct diagnosis is scored on the server
def test_correct_diagnosis(as_, start, categories):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    as_(ALICE).post(f"{path}/actions", {"actionId": ECG_ID})
    res = as_(ALICE).post(
        f"{path}/submission",
        {
            "hypothesisCategoryId": categories["adverse-drug-reaction"],
            "confidence": "reasonably_confident",
            "score": 999999,
            "isCorrect": True,
        },
    )
    body = res.json()
    # 950 left + 9 moves x 20 (2% of 1000), x1 confidence
    assert res.status_code == 201
    assert (body["isCorrect"], body["score"]) == (True, 1130)
    after = body["session"]
    assert after["status"] == "submitted"
    assert (after["canRetry"], after["canReveal"]) == (False, False)
    assert after["correctCategory"]["slug"] == "adverse-drug-reaction"
    assert after["completedAt"]

    assert as_(ALICE).get("/me/stats").json() == {
        "totalScore": 1130,
        "currentStreak": 1,
        "casesCompleted": 1,
    }
    replay = as_(ALICE).post("/sessions", {"caseId": PUBLIC_CASE_ID})
    assert error_of(replay) == (409, "CASE_SOLVED")


# A submitted attempt is locked
def test_locked_after_submission(as_, start, submit):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    submit(ALICE, session["id"], "infection", "unsure")
    after = [
        submit(ALICE, session["id"], "adverse-drug-reaction", "certain"),
        as_(ALICE).post(f"{path}/actions", {"actionId": ECG_ID}),
        as_(ALICE).post(f"{path}/questions", {"body": "Too late?"}),
    ]
    assert [error_of(res)[1] for res in after] == ["SESSION_LOCKED"] * 3


# After a miss the answer stays secret; the retry starts at 75%
def test_miss_then_retry(as_, start, submit, categories):
    first = start(ALICE)
    miss = submit(ALICE, first["id"], "infection", "unsure").json()
    assert (miss["isCorrect"], miss["score"]) == (False, 0)
    assert miss["session"]["canRetry"] is True
    assert miss["session"]["canReveal"] is True
    assert miss["session"]["correctCategory"] is None
    assert categories["adverse-drug-reaction"] not in json.dumps(miss)

    retry = start(ALICE)
    assert retry["attempt"] == 2
    assert retry["movesRemaining"] == 10
    assert retry["startingPoints"] == 750
    assert retry["actions"] == []

    # The old attempt is no longer the one to retry or reveal from
    old = as_(ALICE).get(f"/sessions/{first['id']}").json()
    assert (old["canRetry"], old["canReveal"]) == (False, False)

    # (750 + 10 moves x 15) x 1.2 for "certain"
    hit = submit(ALICE, retry["id"], "adverse-drug-reaction", "certain")
    assert hit.json()["score"] == 1080


# A confident miss burns a retry
def test_certain_miss_burns_retry(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "infection", "certain")
    third = start(ALICE)
    assert (third["attempt"], third["startingPoints"]) == (3, 500)
    submit(ALICE, third["id"], "infection", "unsure")

    none_left = as_(ALICE).post("/sessions", {"caseId": PUBLIC_CASE_ID})
    assert error_of(none_left) == (409, "NO_ATTEMPTS_LEFT")


# The answer can be revealed only after an attempt ends
def test_reveal(as_, start, submit):
    session = start(ALICE)
    path = f"/sessions/{session['id']}"
    early = as_(ALICE).post(f"{path}/reveal")
    assert error_of(early) == (409, "ATTEMPT_IN_PROGRESS")

    submit(ALICE, session["id"], "infection", "unsure")
    res = as_(ALICE).post(f"{path}/reveal")
    body = res.json()
    assert res.status_code == 200
    assert (body["canRetry"], body["canReveal"]) == (False, False)
    assert body["correctCategory"]["slug"] == "adverse-drug-reaction"
    assert body["revealedAt"]

    replay = as_(ALICE).post("/sessions", {"caseId": PUBLIC_CASE_ID})
    assert error_of(replay)[1] == "SOLUTION_REVEALED"


# Only the latest attempt can be revealed
def test_reveal_only_latest(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "infection", "unsure")
    second = start(ALICE)
    submit(ALICE, second["id"], "infection", "unsure")
    res = as_(ALICE).post(f"/sessions/{first['id']}/reveal")
    assert error_of(res) == (409, "NOT_LATEST_ATTEMPT")


# --- Practice runs (replay for zero points) ---


# Start a practice run of the public case and check it worked
def practise(as_, user_id):
    res = as_(user_id).post(
        "/sessions", {"caseId": PUBLIC_CASE_ID, "practice": True}
    )
    assert res.status_code == 201, res.text
    return res.json()


# An unfinished case can't be practised: not before playing it, and
# not while a retry is still left
def test_no_practice_before_finished(as_, start, submit):
    replay = {"caseId": PUBLIC_CASE_ID, "practice": True}
    assert error_of(as_(ALICE).post("/sessions", replay)) == (
        409,
        "CASE_NOT_FINISHED",
    )
    first = start(ALICE)
    submit(ALICE, first["id"], "infection", "unsure")
    listed = as_(ALICE).get("/sessions").json()
    assert [row["canPractice"] for row in listed] == [False]
    assert error_of(as_(ALICE).post("/sessions", replay))[1] == (
        "CASE_NOT_FINISHED"
    )


# A solved case replays for 0 points, as often as liked, and never
# changes the score, streak, completed count or solved count
def test_practice_after_solving(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "adverse-drug-reaction", "unsure")
    stats = as_(ALICE).get("/me/stats").json()

    run = practise(as_, ALICE)
    assert (run["isPractice"], run["attempt"]) == (True, 1)
    assert (run["startingPoints"], run["movesRemaining"]) == (1000, 10)
    assert (run["canRetry"], run["canReveal"]) == (False, False)
    hit = submit(ALICE, run["id"], "adverse-drug-reaction", "certain")
    assert (hit.json()["isCorrect"], hit.json()["score"]) == (True, 0)

    again = practise(as_, ALICE)
    assert again["attempt"] == 2
    submit(ALICE, again["id"], "infection", "certain")

    assert as_(ALICE).get("/me/stats").json() == stats
    body = as_(ALICE).get("/disciplines").json()
    solved = {d["slug"]: d["solvedCount"] for d in body if d["solvedCount"]}
    assert solved == {"internal-medicine": 1}

    listed = as_(ALICE).get("/sessions").json()
    assert [r["isPractice"] for r in listed] == [True, True, False]
    assert all(r["canPractice"] for r in listed)
    # A practice run can't reveal or retry anything
    reveal = as_(ALICE).post(f"/sessions/{again['id']}/reveal")
    assert error_of(reveal) == (409, "PRACTICE_RUN")


# Running out of attempts also opens practice, and solving a practice
# run doesn't count as solving the case
def test_practice_after_running_out(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "infection", "certain")
    last = start(ALICE)
    submit(ALICE, last["id"], "infection", "unsure")

    run = practise(as_, ALICE)
    submit(ALICE, run["id"], "adverse-drug-reaction", "unsure")
    stats = as_(ALICE).get("/me/stats").json()
    assert (stats["totalScore"], stats["casesCompleted"]) == (0, 0)
    body = as_(ALICE).get("/disciplines").json()
    assert all(d["solvedCount"] == 0 for d in body)


# A practice run locks like any other: a second submission, or one
# after the run failed, is refused rather than crashing (H14)
def test_practice_run_locks(as_, start, submit, admin):
    first = start(ALICE)
    submit(ALICE, first["id"], "adverse-drug-reaction", "unsure")

    run = practise(as_, ALICE)
    assert submit(ALICE, run["id"], "infection", "unsure").status_code == 201
    again = submit(ALICE, run["id"], "adverse-drug-reaction", "certain")
    assert error_of(again) == (409, "SESSION_LOCKED")

    failed = practise(as_, ALICE)
    admin.execute(
        "update player_sessions set status = 'failed', completed_at = now()"
        " where id = %s",
        [failed["id"]],
    )
    late = submit(ALICE, failed["id"], "adverse-drug-reaction", "certain")
    assert error_of(late) == (409, "SESSION_LOCKED")


# An open practice run is resumed rather than doubled
def test_practice_resumes(as_, start, submit):
    first = start(ALICE)
    submit(ALICE, first["id"], "adverse-drug-reaction", "unsure")
    run = practise(as_, ALICE)
    res = as_(ALICE).post(
        "/sessions", {"caseId": PUBLIC_CASE_ID, "practice": True}
    )
    assert (res.status_code, res.json()["id"]) == (200, run["id"])


# An unknown category id is refused
def test_unknown_category(as_, start):
    session = start(ALICE)
    res = as_(ALICE).post(
        f"/sessions/{session['id']}/submission",
        {
            "hypothesisCategoryId": "aaaaaaaa-aaaa-4aaa-8aaa-0000000000cc",
            "confidence": "unsure",
        },
    )
    assert error_of(res) == (400, "INVALID_INPUT")


# --- Concurrency: the row lock is what keeps these honest ---


# Run calls at the same time on separate threads; returns results
def at_once(*calls):
    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(lambda call: call(), calls))


# Eight questions at once can never spend more than 10 moves
def test_never_overspends(as_, start):
    session = start(ALICE)
    path = f"/sessions/{session['id']}/questions"
    alice = as_(ALICE)
    # 10 moves buy five 2-move questions; eight arrive together
    replies = at_once(
        *[
            lambda i=i: alice.post(path, {"body": f"Question {i}"})
            for i in range(8)
        ]
    )
    statuses = sorted(res.status_code for res in replies)
    assert statuses == [201] * 5 + [409] * 3

    view = alice.get(f"/sessions/{session['id']}").json()
    assert (view["movesRemaining"], view["pointsRemaining"]) == (0, 250)
    assert len(view["questions"]) == 5


# Three submissions at once: exactly one is accepted
def test_one_of_simultaneous_submissions(start, submit):
    session = start(ALICE)
    sid = session["id"]
    replies = at_once(
        lambda: submit(ALICE, sid, "adverse-drug-reaction", "certain"),
        lambda: submit(ALICE, sid, "adverse-drug-reaction", "unsure"),
        lambda: submit(ALICE, sid, "infection", "certain"),
    )
    assert sorted(res.status_code for res in replies) == [201, 409, 409]


# Five starts at once open exactly one attempt
def test_one_of_simultaneous_starts(as_):
    alice = as_(ALICE)
    replies = at_once(
        *[
            lambda: alice.post("/sessions", {"caseId": PUBLIC_CASE_ID})
            for _ in range(5)
        ]
    )
    assert [res.status_code for res in replies].count(201) == 1
    assert len({res.json()["id"] for res in replies}) == 1


# --- A real Supabase token, checked against the live key set (S2) ---


# Public anon key of the local stack (needed to call Supabase Auth)
def local_anon_key():
    if key := os.environ.get("SUPABASE_ANON_KEY"):
        return key
    status = subprocess.run(
        "npx supabase status -o env",
        shell=True,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return re.search(r'^ANON_KEY="?([^"\n]+)"?$', status, re.M).group(1)


# Log in to the local Supabase as the seed player; returns the token
def real_login_token():
    res = httpx2.post(
        f"{SUPABASE_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": local_anon_key()},
        json={
            "email": "player@example.com",
            "password": "diagnosis-local",  # gitleaks:allow
            # CAPTCHA is on (S4); the local test secret accepts this
            "gotrue_meta_security": {"captcha_token": TURNSTILE_TEST_TOKEN},
        },
        timeout=30,
    )
    res.raise_for_status()
    return res.json()["access_token"]


# A token Supabase itself issued passes; one changed character fails
def test_real_supabase_token(pool):
    settings = load_settings(
        {"SUPABASE_URL": SUPABASE_URL, "DATABASE_URL": API_URL}
    )
    live = TestClient(create_app(pool, TokenVerifier(settings.auth)))
    token = real_login_token()
    me = live.get("/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["id"] == SEED_PLAYER_ID
    assert me.json()["role"] == "player"

    flipped = "B" if token[-2] == "A" else "A"
    tampered = token[:-2] + flipped + token[-1]
    bad = live.get("/me", headers={"Authorization": f"Bearer {tampered}"})
    assert bad.status_code == 401


# A connection that died while idle is replaced, not handed out
def test_pool_replaces_dead_connection(admin):
    pool = create_pool(API_URL)
    try:
        pool.wait()  # one idle connection, so it is the one reused
        query = "select pg_backend_pid() as pid"
        with pool.connection() as conn:
            dead = conn.execute(query).fetchone()["pid"]
        # Wait (up to 5 s) until the server has really dropped it
        admin.execute("select pg_terminate_backend(%s, 5000)", [dead])
        with pool.connection() as conn:
            assert conn.execute(query).fetchone()["pid"] != dead
    finally:
        pool.close()
