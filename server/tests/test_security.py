# Author:      Wajid Ali Saleem Chaudhry
# Description: API hardening (S16, S20) without a database — security
#              headers on every kind of response, docs off by default,
#              no CORS, rate limits per IP and per user, and the
#              access-log filter.

import logging

import pytest
from fastapi.testclient import TestClient

from app import main
from app.api.ratelimit import RateLimiter
from app.api.security import API_HEADERS, AccessLogPrivacy
from app.config import AuthSettings, Settings
from app.main import create_app
from tests.helpers import TestIssuer
from tests.test_auth import USER_ID, NoProfilePool

OTHER_USER = "11111111-1111-4111-8111-000000000099"
ORG_ID = "00000000-0000-4000-8000-000000000099"


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return TestIssuer()


# A fresh app with rate limits on (and a crashing route for the 500).
# The clock is frozen so no window can roll over partway through a test.
def limited_app(issuer, **options):
    limiter = RateLimiter(clock=lambda: 0.0)
    app = create_app(
        NoProfilePool(), issuer.verifier, limiter=limiter, **options
    )

    # Crash with a message that must not reach the client
    @app.get("/boom")
    def boom():
        raise RuntimeError("internal detail")

    return app


# The app with limits on, errors returned as replies
@pytest.fixture
def client(issuer):
    return TestClient(limited_app(issuer), raise_server_exceptions=False)


# Do these headers carry every API security header?
def has_api_headers(headers) -> bool:
    return all(
        headers.get(name) == value for name, value in API_HEADERS.items()
    )


# --- Headers ---


# Every kind of reply carries the security headers
def test_headers_on_every_kind_of_response(client, issuer):
    token = issuer.auth(USER_ID)
    responses = {
        200: client.get("/health"),
        401: client.get("/cases"),
        403: client.get("/cases", headers=token),
        404: client.get("/no-such-route"),
        413: client.post(
            "/me", content=b"x" * 200_000, headers={"content-length": "200000"}
        ),
        500: client.get("/boom"),
    }
    for status, res in responses.items():
        assert res.status_code == status
        assert has_api_headers(res.headers), status
    assert "internal detail" not in responses[500].text


# A 429 says how long to wait and keeps the headers
def test_rate_limited_reply_has_headers_and_retry_after(issuer):
    client = TestClient(limited_app(issuer))
    for _ in range(300):
        client.get("/nope")
    res = client.get("/nope")
    assert res.status_code == 429
    assert res.json()["error"]["code"] == "RATE_LIMITED"
    assert int(res.headers["retry-after"]) >= 1
    assert "try again in" in res.json()["error"]["message"]
    assert has_api_headers(res.headers)


# --- Docs ---


# No interactive docs unless asked for
def test_docs_are_off_by_default(client):
    for path in ("/docs", "/openapi.json", "/redoc"):
        assert client.get(path).status_code == 404


# API_DOCS=1 serves the docs; only their page skips the CSP
def test_docs_on_for_local_development(issuer):
    client = TestClient(limited_app(issuer, docs=True))
    page = client.get("/docs")
    assert page.status_code == 200
    # Swagger UI needs scripts, so only its page skips the strict CSP
    assert "content-security-policy" not in page.headers
    assert page.headers["x-frame-options"] == "DENY"
    schema = client.get("/openapi.json")
    assert schema.status_code == 200
    assert has_api_headers(schema.headers)


# --- CORS ---


# Another site's preflight gets no CORS permission
def test_other_sites_get_no_cors_permission(client):
    res = client.options(
        "/cases",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "authorization",
        },
    )
    assert not any(
        name.lower().startswith("access-control-") for name in res.headers
    )


# --- Rate limits ---


# A request without a token is counted once, not twice
def test_tokenless_requests_are_counted_once(issuer):
    client = TestClient(limited_app(issuer))
    # 200 requests, each counted once (by the middleware only)
    codes = {client.get("/cases").status_code for _ in range(200)}
    assert codes == {401}


# A header that isn't a valid token counts per IP on every path, even
# ones that never check a token (unknown routes)
@pytest.mark.parametrize(
    "header", ["x", "Bearer not.a.token"], ids=["junk", "forged"]
)
def test_any_unverified_header_counts_against_the_ip(issuer, header):
    client = TestClient(limited_app(issuer))
    headers = {"Authorization": header}
    codes = [
        client.get("/nope", headers=headers).status_code for _ in range(301)
    ]
    assert codes[:300] == [404] * 300
    assert codes[300] == 429


# /health is never counted or verified, so uptime probes from one
# address keep working while that address is limited (M17)
def test_health_is_exempt_from_limits(issuer, monkeypatch):
    client = TestClient(limited_app(issuer))
    bad = {"Authorization": "Bearer not.a.token"}
    for _ in range(301):
        client.get("/nope", headers=bad)
    checks = []
    monkeypatch.setattr(
        issuer.verifier, "verify_identity", lambda token: checks.append(token)
    )
    codes = {client.get("/health", headers=bad).status_code for _ in range(50)}
    assert codes == {200}
    assert checks == []


# Forged tokens on a protected route count per IP
def test_bad_tokens_count_against_the_ip(issuer):
    client = TestClient(limited_app(issuer))
    bad = {"Authorization": "Bearer not.a.token"}
    codes = [client.get("/cases", headers=bad).status_code for _ in range(301)]
    assert codes[:300] == [401] * 300
    assert codes[300] == 429


# Junk from one machine can't lock out signed-in users sharing its IP
# (a campus behind one address): valid tokens skip the IP limit (M17)
def test_flooded_ip_still_serves_valid_tokens(issuer):
    client = TestClient(limited_app(issuer))
    bad = {"Authorization": "Bearer not.a.token"}
    for _ in range(301):
        client.get("/cases", headers=bad)
    assert client.get("/cases", headers=bad).status_code == 429
    good = issuer.auth(USER_ID)
    assert client.get("/cases", headers=good).status_code == 403


# Signed-in users have their own limit, not their IP's
def test_signed_in_requests_are_limited_per_user(issuer):
    client = TestClient(limited_app(issuer))
    token = issuer.auth(USER_ID)
    codes = [
        client.get("/cases", headers=token).status_code for _ in range(121)
    ]
    assert codes[:120] == [403] * 120
    assert codes[120] == 429
    # Someone else on the same IP is unaffected
    other = issuer.auth(OTHER_USER)
    assert client.get("/cases", headers=other).status_code == 403


# Writes are limited more tightly than reads
def test_writes_have_a_tighter_limit(issuer):
    client = TestClient(limited_app(issuer))
    token = issuer.auth(USER_ID)
    codes = [
        client.patch("/me", json={}, headers=token).status_code
        for _ in range(61)
    ]
    assert codes[:60] == [403] * 60
    assert codes[60] == 429


# Join codes, account deletes, avatar uploads and data exports have
# hourly caps; the limit counts the verified caller before the route
# runs, so the stub pool's refusals still count
@pytest.mark.parametrize(
    ("method", "path", "body", "allowed"),
    [
        ("POST", "/me/org", {"code": "ABCD-EFGH"}, 10),
        ("DELETE", "/me", None, 5),
        ("PUT", "/me/avatar", None, 20),
        ("GET", "/me/export", None, 5),
        ("GET", f"/admin/orgs/{ORG_ID}/export", None, 10),
    ],
    ids=[
        "join-codes",
        "account-deletes",
        "avatar-uploads",
        "data-exports",
        "org-exports",
    ],
)
def test_route_limits_per_hour(issuer, method, path, body, allowed):
    client = TestClient(limited_app(issuer))
    token = issuer.auth(USER_ID)
    codes = [
        client.request(method, path, json=body, headers=token).status_code
        for _ in range(allowed + 1)
    ]
    assert 429 not in codes[:allowed]
    assert codes[allowed] == 429


# Apps built without a limiter (tests) never limit
def test_limits_are_off_without_a_limiter(issuer):
    client = TestClient(create_app(NoProfilePool(), issuer.verifier))
    assert {client.get("/health").status_code for _ in range(350)} == {200}


# --- Production wiring ---


# The production app has limits on, docs off and the log filter
def test_build_app_turns_limits_on_and_docs_off(monkeypatch):
    settings = Settings(
        database_url="postgresql://unused",
        auth=AuthSettings(jwks_url="http://unused/jwks", issuer="x"),
    )
    monkeypatch.setattr(main, "load_settings", lambda: settings)
    monkeypatch.setattr(main, "create_pool", lambda _url: NoProfilePool())
    app = main.build_app()
    assert app.state.limiter.enabled is True
    assert app.docs_url is None and app.openapi_url is None
    access = logging.getLogger("uvicorn.access")
    assert any(isinstance(f, AccessLogPrivacy) for f in access.filters)


# --- Access log (S20) ---


# Access log lines lose the query string and the client IP
def test_access_log_drops_query_strings_and_client_ips():
    record = logging.LogRecord(
        "uvicorn.access",
        logging.INFO,
        __file__,
        1,
        '%s - "%s %s HTTP/%s" %d',
        (
            "203.0.113.9:5123",
            "GET",
            "/admin/users?q=sam%40uni.ac.uk",
            "1.1",
            200,
        ),
        None,
    )
    assert AccessLogPrivacy().filter(record) is True
    line = record.getMessage()
    assert line == '- - "GET /admin/users HTTP/1.1" 200'
    assert "203.0.113.9" not in line and "sam" not in line


# Other log records pass through unchanged
def test_access_log_filter_leaves_other_records_alone():
    record = logging.LogRecord(
        "uvicorn.access", logging.INFO, __file__, 1, "plain", None, None
    )
    assert AccessLogPrivacy().filter(record) is True
    assert record.getMessage() == "plain"
