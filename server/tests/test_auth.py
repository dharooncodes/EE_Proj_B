# Author:      Wajid Ali Saleem Chaudhry
# Description: Token checks (S2) — only a genuine, unexpired Supabase
#              token for this API gets past the auth dependency.

import base64
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from app.auth import tokens
from app.auth.tokens import InvalidTokenError, KeysUnavailableError
from app.main import create_app
from tests.helpers import SETTINGS, TestIssuer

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


# --- Key lookup ---


# A fake Supabase JWKS endpoint and clock behind the real key lookup.
# `keys` is what it publishes, `error` is raised instead when set.
class FakeJwks:
    # Publish one key, "known", at time zero
    def __init__(self):
        self.private = ec.generate_private_key(ec.SECP256R1())
        public = self.private.public_key()
        jwk = json.loads(jwt.algorithms.ECAlgorithm.to_jwk(public))
        self.keys = [jwk | {"kid": "known", "use": "sig", "alg": "ES256"}]
        self.error = None
        self.fetches = 0
        self.now = 1000.0

    # Stand-in for the network call
    def fetch(self):
        self.fetches += 1
        if self.error:
            raise self.error
        return {"keys": self.keys}

    # A token signed by our key, naming key id `kid`
    def token(self, kid="known"):
        return jwt.encode(
            {"sub": "x"}, self.private, algorithm="ES256", headers={"kid": kid}
        )


# The fake endpoint wired in place of the network and the clock
@pytest.fixture
def jwks(monkeypatch):
    fake = FakeJwks()

    # As PyJWT's fetch_data, which fills its cache on success
    def fetch_data(client):
        data = fake.fetch()
        client.jwk_set_cache.put(data)
        client._last_successful_fetch = time.monotonic()
        return data

    monkeypatch.setattr(jwt.PyJWKClient, "fetch_data", fetch_data)
    monkeypatch.setattr(time, "monotonic", lambda: fake.now)
    return fake


# The JWKS fetch gives up after a few seconds, not PyJWT's 30 (M17)
def test_jwks_fetch_has_a_short_timeout():
    client = tokens.jwks_key_lookup("http://unused/jwks").__self__
    assert client.timeout == tokens.JWKS_TIMEOUT <= 5
    assert client.cooldown_duration == tokens.JWKS_REFRESH_COOLDOWN


# Tokens naming an unknown key don't each refetch the JWKS: after a
# fetch the client cools down, so a flood of forged kids costs at most
# one network call per cooldown (M17)
def test_unknown_key_ids_refetch_at_most_once_per_cooldown(jwks):
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    lookup(jwks.token())
    jwks.now += tokens.JWKS_REFRESH_COOLDOWN + 1
    for attempt in range(20):
        with pytest.raises(jwt.PyJWKClientError):
            lookup(jwks.token(f"forged-{attempt}"))
    assert jwks.fetches == 2  # the first load and a single refresh
    assert lookup(jwks.token()).key_id == "known"
    assert jwks.fetches == 2


# A key Supabase stops publishing is refused once the cached set
# expires, without a restart
def test_revoked_key_is_refused_after_the_cache_expires(jwks):
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    assert lookup(jwks.token()).key_id == "known"
    jwks.keys = [jwks.keys[0] | {"kid": "replacement"}]
    jwks.now += tokens.JWKS_LIFESPAN + 1
    with pytest.raises(jwt.PyJWKClientError):
        lookup(jwks.token())


# A published key meant for encryption can't sign tokens, cached or not
def test_encryption_key_is_refused(jwks):
    jwks.keys = [*jwks.keys, jwks.keys[0] | {"kid": "enc", "use": "enc"}]
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    lookup(jwks.token())
    with pytest.raises(jwt.PyJWKClientError):
        lookup(jwks.token("enc"))


# Any failure to load the keys is an outage, not a bad token
@pytest.mark.parametrize(
    "error",
    [
        jwt.PyJWKClientConnectionError("down"),
        jwt.PyJWKSetError("no usable keys"),
        json.JSONDecodeError("not JSON", "<html>", 0),
        ConnectionResetError("reset mid-read"),
        TypeError("odd key field"),
    ],
    ids=["unreachable", "no-keys", "not-json", "reset", "odd-key"],
)
def test_failed_key_fetch_is_not_an_invalid_token(jwks, error):
    jwks.error = error
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    verifier = tokens.TokenVerifier(SETTINGS, lookup)
    with pytest.raises(KeysUnavailableError):
        verifier.verify(jwks.token())


# During an outage only one request per retry gap waits on the network;
# the keys load again once Supabase is back
def test_failed_key_fetch_backs_off_then_recovers(jwks):
    jwks.error = jwt.PyJWKClientConnectionError("down")
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    for _ in range(20):
        with pytest.raises(KeysUnavailableError):
            lookup(jwks.token())
    assert jwks.fetches == 1
    jwks.error = None
    jwks.now += tokens.JWKS_RETRY_SECONDS + 1
    assert lookup(jwks.token()).key_id == "known"


# Keys already cached keep working through a short outage, even after
# an unknown key id has forced a refresh that failed
def test_cached_keys_survive_a_short_outage(jwks):
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    lookup(jwks.token())
    jwks.error = jwt.PyJWKClientConnectionError("down")
    jwks.now += tokens.JWKS_REFRESH_COOLDOWN + 1
    with pytest.raises(KeysUnavailableError):
        lookup(jwks.token("forged"))
    assert lookup(jwks.token()).key_id == "known"


# A fetch that hangs holds up only the request that started it: cached
# keys still work, and more unknown ids fail at once instead of queueing
def test_slow_fetch_does_not_block_cached_keys(jwks, monkeypatch):
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    lookup(jwks.token())
    jwks.now += tokens.JWKS_REFRESH_COOLDOWN + 1
    started, release = threading.Event(), threading.Event()

    # A fetch that hangs until released, then fails
    def hang():
        started.set()
        release.wait(10)
        raise jwt.PyJWKClientConnectionError("timed out")

    monkeypatch.setattr(jwks, "fetch", hang)
    with ThreadPoolExecutor(2) as pool:
        forged = pool.submit(lookup, jwks.token("forged"))
        try:
            assert started.wait(5)
            valid = pool.submit(lookup, jwks.token())
            assert valid.result(timeout=5).key_id == "known"
            queued = pool.submit(lookup, jwks.token("forged-2"))
            with pytest.raises(KeysUnavailableError, match="in progress"):
                queued.result(timeout=5)
        finally:
            release.set()
        with pytest.raises(KeysUnavailableError):
            forged.result(timeout=5)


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


# Keys that can't be loaded -> 503, never a 401: the client signs out on
# a 401, and the token may be fine
def test_key_outage_is_503_not_401(jwks):
    jwks.error = jwt.PyJWKClientConnectionError("down")
    lookup = tokens.jwks_key_lookup("http://unused/jwks")
    verifier = tokens.TokenVerifier(SETTINGS, lookup)
    client = TestClient(create_app(NoProfilePool(), verifier))
    headers = {"Authorization": f"Bearer {jwks.token()}"}
    res = client.get("/cases", headers=headers)
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "AUTH_UNAVAILABLE"
    assert res.headers["retry-after"] == str(tokens.JWKS_RETRY_SECONDS)
    assert res.headers["cache-control"] == "no-store"
    assert res.headers["x-request-id"]
    # No token, or not a token at all: still a plain 401
    assert call(client) == (401, "UNAUTHENTICATED")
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
