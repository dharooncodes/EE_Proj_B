# Author:      Wajid Ali Saleem Chaudhry
# Description: API tests for accepting the terms again (compliance L1)
#              against the local Supabase stack — the gate, the routes
#              left open, POST /me/accept-terms and the history rows.

import time

import pytest
from fastapi.testclient import TestClient

from app.db.pool import create_pool
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from tests.helpers import TestIssuer
from tests_db.helpers import API_URL, email_for

ME = "eeeeeeee-eeee-4eee-8eee-000000000001"
OLD_TERMS = "2026-01-01"

# What the accept screen sends once both boxes are ticked
ACCEPT = {"acceptedTerms": True, "termsVersion": TERMS_VERSION}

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


# The app under test, with the minimum age a test may raise
@pytest.fixture(scope="module")
def app(pool, issuer):
    return create_app(pool, issuer.verifier)


# A client for the app; the minimum age is put back after each test
@pytest.fixture
def client(app):
    with TestClient(app) as client:
        minimum = app.state.min_age
        yield client
        app.state.min_age = minimum


# Calls the API as ME, returning the response whatever its status
@pytest.fixture
def me(client, issuer):
    headers = issuer.auth(ME, claims={"email": email_for(ME)})

    # METHOD path with an optional JSON body
    def call(method, path, body=None):
        return client.request(method, path, json=body, headers=headers)

    return call


# ME's account, its terms set by the test: a profile made on old
# terms, before the age gate
@pytest.fixture
def stale(committed):
    committed.account(ME)
    committed.conn.execute(
        "update users set terms_version = %s, age_confirmed_at = null,"
        " confirmed_min_age = null where id = %s",
        [OLD_TERMS, ME],
    )
    return committed


# The code of an error response
def code_of(res) -> str:
    return res.json()["error"]["code"]


# ME's history rows, oldest first
def history(conn) -> list[dict]:
    return conn.execute(
        "select terms_version, confirmed_min_age from terms_acceptances"
        " where user_id = %s order by accepted_at, id",
        [ME],
    ).fetchall()


# --- The gate ---


# On current terms: nothing to accept, the app works
def test_current_user_is_not_asked(committed, me):
    committed.account(ME)
    profile = me("GET", "/me").json()
    assert profile["needsTermsAcceptance"] is False
    assert me("GET", "/me/stats").status_code == 200


# On old terms: the profile says so and other routes refuse
def test_old_terms_are_refused(stale, me):
    assert me("GET", "/me").json()["needsTermsAcceptance"] is True
    for method, path in [
        ("GET", "/me/stats"),
        ("GET", "/disciplines"),
        ("PATCH", "/me"),
        # Staff routes too: their role checks build on the same gate
        ("GET", "/org/members"),
    ]:
        res = me(method, path, {"displayName": "x"})
        assert (res.status_code, code_of(res)) == (403, "TERMS_OUTDATED")


# Someone who won't accept can still see their picture and take their
# data (no picture here: 404, not the gate's 403)
def test_avatar_and_export_stay_open(stale, me):
    assert me("GET", "/me/avatar").status_code == 404
    assert me("GET", "/me/export").status_code == 200


# ... and can still delete the account, with a password just typed
def test_delete_stays_open(stale, client, issuer):
    claims = {
        "email": email_for(ME),
        "amr": [{"method": "password", "timestamp": int(time.time())}],
    }
    res = client.delete("/me", headers=issuer.auth(ME, claims=claims))
    assert res.status_code == 204


# Raising the minimum age asks everyone below it again
def test_raised_minimum_asks_again(committed, me, app):
    committed.account(ME)
    app.state.min_age = 21
    profile = me("GET", "/me").json()
    assert (profile["needsTermsAcceptance"], profile["minAge"]) == (True, 21)
    assert code_of(me("GET", "/me/stats")) == "TERMS_OUTDATED"

    # The screen confirms the minimum the profile gave it
    res = me("POST", "/me/accept-terms", ACCEPT | {"confirmedMinAge": 21})
    assert res.json()["needsTermsAcceptance"] is False


# --- Accepting again ---


# Accepting the current terms opens the app and adds a history row,
# keeping the old one
def test_accept_again(stale, me):
    res = me("POST", "/me/accept-terms", ACCEPT | {"confirmedMinAge": 18})
    assert res.status_code == 200
    body = res.json()
    assert (body["termsVersion"], body["needsTermsAcceptance"]) == (
        TERMS_VERSION,
        False,
    )
    assert me("GET", "/me/stats").status_code == 200

    row = stale.conn.execute(
        "select confirmed_min_age, age_confirmed_at is not null as at"
        " from users where id = %s",
        [ME],
    ).fetchone()
    assert row == {"confirmed_min_age": 18, "at": True}
    # The first row is the profile's creation, on the current terms,
    # before the test made them old
    assert history(stale.conn) == [
        {"terms_version": TERMS_VERSION, "confirmed_min_age": 18},
        {"terms_version": TERMS_VERSION, "confirmed_min_age": 18},
    ]


# Old text, an age under the minimum or an unticked box change nothing
@pytest.mark.parametrize(
    ("body", "expected"),
    [
        (
            ACCEPT | {"termsVersion": OLD_TERMS, "confirmedMinAge": 18},
            (409, "TERMS_CHANGED"),
        ),
        (ACCEPT | {"confirmedMinAge": 13}, (403, "AGE_REQUIREMENT")),
        (ACCEPT | {"confirmedMinAge": 17}, (403, "AGE_REQUIREMENT")),
        (
            ACCEPT | {"acceptedTerms": False, "confirmedMinAge": 18},
            (400, "INVALID_INPUT"),
        ),
    ],
)
def test_refused_acceptance(stale, me, body, expected):
    res = me("POST", "/me/accept-terms", body)
    assert (res.status_code, code_of(res)) == expected
    assert me("GET", "/me").json()["needsTermsAcceptance"] is True
    assert len(history(stale.conn)) == 1


# Accepting with nothing owed changes nothing and adds no history
def test_accept_when_current_is_a_no_op(committed, me):
    committed.account(ME)
    res = me("POST", "/me/accept-terms", ACCEPT | {"confirmedMinAge": 18})
    assert res.json()["needsTermsAcceptance"] is False
    assert len(history(committed.conn)) == 1


# Without a profile there is nothing to accept again: sign up first
def test_accept_needs_a_profile(committed, me):
    committed.account(ME, profile=False)
    res = me("POST", "/me/accept-terms", ACCEPT | {"confirmedMinAge": 18})
    assert code_of(res) == "PROFILE_REQUIRED"


# The export lists every acceptance (L1)
def test_export_lists_acceptances(stale, me):
    me("POST", "/me/accept-terms", ACCEPT | {"confirmedMinAge": 18})
    export = me("GET", "/me/export").json()
    versions = [row["termsVersion"] for row in export["termsAcceptances"]]
    assert versions == [TERMS_VERSION, TERMS_VERSION]


# The API can't write the history or the terms columns itself; only
# the definer function and trigger can
def test_api_cannot_write_history(stale, pool):
    with pool.connection() as conn:
        for statement in [
            "insert into terms_acceptances (user_id, accepted_at)"
            " values (%s, now())",
            "update users set terms_version = 'x' where id = %s",
            "update terms_acceptances set terms_version = 'x'"
            " where user_id = %s",
            "delete from terms_acceptances where user_id = %s",
        ]:
            with (
                pytest.raises(Exception, match="permission denied"),
                conn.transaction(),
            ):
                conn.execute(statement, [ME])
