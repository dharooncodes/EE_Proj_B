# Author:      Wajid Ali Saleem Chaudhry
# Description: Security logging (H19) without a database — a request ID
#              on replies and log lines, and one log line for each 401,
#              403 and 429 that leaves out tokens, queries and emails.

import logging

import pytest
from fastapi.testclient import TestClient

from app.api import logs
from app.api.logs import RequestIdFilter
from app.api.ratelimit import RateLimiter
from app.main import create_app
from tests.helpers import TestIssuer
from tests.test_auth import USER_ID, NoProfilePool

# Throwaway signing key for this file
ISSUER = TestIssuer()


# The app, with a crashing route so an error line carries the id
def make_app(limiter=None):
    app = create_app(NoProfilePool(), ISSUER.verifier, limiter=limiter)

    # Crash so CatchUnexpected logs under the request's id
    @app.get("/boom")
    def boom():
        raise RuntimeError("internal detail")

    return app


# A client that returns errors as replies
@pytest.fixture
def client():
    return TestClient(make_app(), raise_server_exceptions=False)


# The lines the security logger wrote
def denials(caplog):
    return [r.getMessage() for r in caplog.records if r.name == "app.security"]


# --- Request ID ---


# Every reply carries a fresh id when none was sent
def test_reply_carries_a_request_id(client):
    res = client.get("/health")
    assert len(res.headers["x-request-id"]) == 32


# A plain incoming id is kept
def test_plain_incoming_id_is_kept(client):
    res = client.get("/health", headers={"X-Request-ID": "abc-12345678"})
    assert res.headers["x-request-id"] == "abc-12345678"


# An odd incoming id is replaced
def test_odd_incoming_id_is_replaced(client):
    res = client.get("/health", headers={"X-Request-ID": "bad id\t;x"})
    assert res.headers["x-request-id"] != "bad id\t;x"
    assert len(res.headers["x-request-id"]) == 32


# Log lines made while handling a request carry its id
def test_log_lines_carry_the_request_id(client, caplog):
    caplog.handler.addFilter(RequestIdFilter())
    with caplog.at_level(logging.INFO, logger="app"):
        res = client.get("/boom", headers={"X-Request-ID": "abc-12345678"})
    assert res.status_code == 500
    assert {r.request_id for r in caplog.records} == {"abc-12345678"}


# --- Refusals ---


# No token: one 401 line, with a dash for the user
def test_401_is_logged(client, caplog):
    with caplog.at_level(logging.INFO, logger="app.security"):
        client.get("/me?email=a@b.example")
    (line,) = denials(caplog)
    assert line == (
        "denied status=401 code=UNAUTHENTICATED method=GET path=/me user=-"
    )


# A valid token without a profile: a 403 line naming the user id
def test_403_is_logged_with_the_user(client, caplog):
    with caplog.at_level(logging.INFO, logger="app.security"):
        client.get("/me", headers=ISSUER.auth(USER_ID))
    (line,) = denials(caplog)
    assert "status=403 code=PROFILE_REQUIRED" in line
    assert f"user={USER_ID}" in line


# Past the anonymous limit: the 429 is logged, without the IP
def test_429_is_logged_without_the_ip(caplog):
    limiter = RateLimiter(clock=lambda: 0.0)
    client = TestClient(make_app(limiter), raise_server_exceptions=False)
    with caplog.at_level(logging.INFO, logger="app.security"):
        for _ in range(400):
            client.get("/me")
    lines = [line for line in denials(caplog) if "status=429" in line]
    assert lines
    assert "testclient" not in lines[0]
    assert "code=RATE_LIMITED" in lines[0]


# A newline in the path can't forge a second log line
def test_path_cannot_forge_a_line(caplog):
    scope = {"method": "GET", "path": "/x\n2026 INFO forged"}
    with caplog.at_level(logging.INFO, logger="app.security"):
        logs.log_denial(scope, 403, "FORBIDDEN")
    (line,) = denials(caplog)
    assert "\n" not in line
    assert "%0A" in line


# A flood of 429s logs a throttled line with a suppressed count
def test_429_lines_are_throttled(caplog, monkeypatch):
    monkeypatch.setattr(logs, "_rate_state", {"last": -1.0, "skipped": 0})
    scope = {"method": "GET", "path": "/me"}
    with caplog.at_level(logging.INFO, logger="app.security"):
        for _ in range(5):
            logs.log_denial(scope, 429, "RATE_LIMITED")
    assert len(denials(caplog)) == 1


# The real handler formats lines from child loggers with the id
def test_configured_handler_formats_child_loggers(capsys):
    app_log = logging.getLogger("app")
    before = list(app_log.handlers)
    try:
        logs.configure_logging()
        logs.configure_logging()
        added = [h for h in app_log.handlers if h not in before]
        assert len(added) == 1
        token = logs.request_id.set("abc-12345678")
        logging.getLogger("app.security").info("hello")
        logs.request_id.reset(token)
    finally:
        for h in app_log.handlers[:]:
            if h not in before:
                app_log.removeHandler(h)
    assert "rid=abc-12345678 hello" in capsys.readouterr().err
