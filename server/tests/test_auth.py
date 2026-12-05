# Author:      Wajid Ali Saleem Chaudhry
# Description: Token checks (S2) — only a genuine, unexpired Supabase
#              token for this API gets past the auth dependency.

import base64
import json
import time
from uuid import UUID

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app.auth import tokens
from app.auth.tokens import InvalidTokenError
from app.main import create_app
from tests.helpers import TestIssuer

USER_ID = UUID("11111111-1111-4111-8111-000000000003")


# Pool stand-in where the sign-in account exists but no profile does,
# so an authenticated request ends in 403 PROFILE_REQUIRED without a
# real database
class NoProfilePool:
    # Yield a connection whose every query finds nothing
    def connection(self):
        return _NoRows()


# Context manager + connection that returns no rows
class _NoRows:
    # Enter the "connection" context
    def __enter__(self):
        return self

    # Leave it without suppressing errors
    def __exit__(self, *_exc):
        return False

    # Any query: no rows, except that the account itself exists
    def execute(self, query, *_args, **_kwargs):
        self._row = {"ok": True} if "account_exists" in str(query) else None
        return self

    # The row for the last query (usually none)
    def fetchone(self):
        return self._row


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return TestIssuer()


# The real app, verifying with the test key, over a profile-less pool
@pytest.fixture(scope="module")
def client(issuer):
    return TestClient(create_app(NoProfilePool(), issuer.verifier))


# Status and error code for GET /cases with these headers
def call(client, headers=None):
    res = client.get("/cases", headers=headers or {})
    return res.status_code, res.json()["error"]["code"]


# --- TokenVerifier ---


# A valid token yields only its user id, whatever metadata it carries
def test_valid_token_returns_user_id(issuer):
    token = issuer.sign(USER_ID, claims={"user_metadata": {"role": "admin"}})
    assert issuer.verifier.verify(token) == USER_ID


# The login's email comes with the id; a missing or odd one is None
@pytest.mark.parametrize(
    ("email", "expected"),
    [("a@example.com", "a@example.com"), (None, None), ("", None), (7, None)],
    ids=["present", "missing", "blank", "not-text"],
)
def test_identity_email(issuer, email, expected):
    token = issuer.sign(USER_ID, claims={"email": email})
    identity = issuer.verifier.verify_identity(token)
    assert (identity.id, identity.email) == (USER_ID, expected)


# When the password was last typed, from Supabase's amr claim; other
# methods and malformed entries are ignored
@pytest.mark.parametrize(
    ("amr", "expected"),
    [
        ([{"method": "password", "timestamp": 1700000000}], 1700000000),
        (
            [
                {"method": "password", "timestamp": 1700000000},
                {"method": "password", "timestamp": 1700000500},
            ],
            1700000500,
        ),
        ([{"method": "otp", "timestamp": 1700000000}], None),
        ([{"method": "password", "timestamp": "1700000000"}], None),
        ([{"method": "password", "timestamp": True}], None),
        (["password"], None),
        ("password", None),
        (None, None),
    ],
    ids=[
        "password",
        "latest",
        "other-method",
        "text-time",
        "bool-time",
        "not-objects",
        "not-a-list",
        "missing",
    ],
)
def test_identity_password_at(issuer, amr, expected):
    token = issuer.sign(USER_ID, claims={"amr": amr})
    assert issuer.verifier.verify_identity(token).password_at == expected


# A token stamped a few seconds in the future (Supabase's clock ahead
# of ours) is still accepted
def test_clock_leeway(issuer):
    now = int(time.time())
    fresh = issuer.sign(USER_ID, claims={"iat": now + 10})
    assert issuer.verifier.verify(fresh) == USER_ID


# Each of these makes a token unacceptable
@pytest.mark.parametrize(
    "claims",
    [
        {"exp": int(time.time()) - 60},  # expired
        {"iss": "https://evil.example/auth/v1"},  # wrong issuer
        {"aud": "anon"},  # wrong audience
        {"is_anonymous": True},  # guest session
        {"sub": None},  # no subject
        {"sub": "not-a-uuid"},  # subject is not a user id
    ],
    ids=["expired", "issuer", "audience", "anonymous", "no-sub", "bad-sub"],
)
def test_rejects_bad_claims(issuer, claims):
    with pytest.raises(InvalidTokenError):
        issuer.verifier.verify(issuer.sign(USER_ID, claims=claims))


# A token signed by anyone else's key is refused
def test_rejects_other_key(issuer):
    other = ec.generate_private_key(ec.SECP256R1())
    with pytest.raises(InvalidTokenError):
        issuer.verifier.verify(issuer.sign(USER_ID, key=other))


# HS256 with a guessed secret, and unsigned "none" tokens, are refused
def test_rejects_hs256_and_unsigned(issuer):
    claims = {"sub": str(USER_ID), "aud": "authenticated"}
    hs256 = jwt.encode(claims, "a-guessable-shared-secret-of-32-bytes", "HS256")
    header = base64.urlsafe_b64encode(b'{"alg":"none"}').rstrip(b"=")
    body = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=")
    unsigned = f"{header.decode()}.{body.decode()}."

    for token in (hs256, unsigned, "not.a.token"):
        with pytest.raises(InvalidTokenError):
            issuer.verifier.verify(token)


# The JWKS fetch gives up after a few seconds, not PyJWT's 30 (M17)
def test_jwks_fetch_has_a_short_timeout(monkeypatch):
    made = {}

    # Record how the client was built instead of making one
    class FakeClient:
        # Keep the arguments for the assertion
        def __init__(self, url, **options):
            made.update(options, url=url)

        # Unused here; key_lookup only needs the bound method
        def get_signing_key_from_jwt(self, token):
            raise AssertionError("not called")

    monkeypatch.setattr(tokens.jwt, "PyJWKClient", FakeClient)
    tokens.jwks_key_lookup("http://unused/jwks")
    assert made["timeout"] == tokens.JWKS_TIMEOUT <= 5
    assert made["cooldown_duration"] == tokens.JWKS_REFRESH_COOLDOWN


# Tokens naming an unknown key don't each refetch the JWKS: after one
# refresh the client cools down, so a flood of forged kids costs at
# most one network call per cooldown (M17)
def test_unknown_key_ids_refetch_at_most_once_per_cooldown(monkeypatch):
    private = ec.generate_private_key(ec.SECP256R1())
    jwk = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(private.public_key()))
    jwk |= {"kid": "known", "use": "sig", "alg": "ES256"}
    fetches = []

    # Stand-in for the network call: count it, serve one known key
    def fetch_data(_client):
        fetches.append(1)
        return {"keys": [jwk]}

    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", fetch_data)
    lookup = tokens.jwks_key_lookup("http://unused/jwks")

    # A token signed by our key, naming key id `kid`
    def token(kid):
        return jwt.encode(
            {"sub": "x"}, private, algorithm="ES256", headers={"kid": kid}
        )

    for attempt in range(20):
        with pytest.raises(jwt.PyJWKClientError):
            lookup(token(f"forged-{attempt}"))
    assert len(fetches) == 2  # the first load and a single refresh
    assert lookup(token("known")).key_id == "known"
    assert len(fetches) == 2


# --- Auth dependency ---


# No bearer token -> 401
def test_missing_or_wrong_scheme_is_401(client):
    assert call(client) == (401, "UNAUTHENTICATED")
    basic = {"Authorization": "Basic dXNlcjpwYXNz"}
    assert call(client, basic) == (401, "UNAUTHENTICATED")


# A bad token -> 401
def test_bad_token_is_401(client):
    bad = {"Authorization": "Bearer not.a.token"}
    assert call(client, bad) == (401, "UNAUTHENTICATED")


# Every 401 names the scheme to retry with (RFC 6750 §3)
def test_401_names_bearer_scheme(client):
    res = client.get("/cases")
    assert res.headers["www-authenticate"] == "Bearer"


# A valid token reaches the profile check
def test_valid_token_reaches_profile_check(client, issuer):
    assert call(client, issuer.auth(USER_ID)) == (403, "PROFILE_REQUIRED")


# "bearer" in any letter case is accepted (RFC 7235)
def test_scheme_is_case_insensitive(client, issuer):
    headers = {"Authorization": f"bearer {issuer.sign(USER_ID)}"}
    assert call(client, headers) == (403, "PROFILE_REQUIRED")


# A malformed id still needs a token first
def test_token_checked_before_ids(client):
    res = client.get("/sessions/not-a-uuid")
    assert res.status_code == 401


# How strongly the session signed in (M4); only an exact "aal2" counts
@pytest.mark.parametrize(
    ("claim", "expected"),
    [
        ("aal2", "aal2"),
        ("aal1", "aal1"),
        ("AAL2", "aal1"),
        (2, "aal1"),
        (["aal2"], "aal1"),
        (None, "aal1"),
    ],
    ids=["aal2", "aal1", "wrong-case", "number", "list", "missing"],
)
def test_identity_aal(issuer, claim, expected):
    token = issuer.sign(USER_ID, claims={"aal": claim})
    assert issuer.verifier.verify_identity(token).aal == expected
