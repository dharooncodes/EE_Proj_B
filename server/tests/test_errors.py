# Author:      Wajid Ali Saleem Chaudhry
# Description: Error replies (S13, S20) — known errors map to stable
#              codes; anything unexpected is a generic 500 that never
#              echoes internals, and is logged without the token.

import logging

import pytest
from fastapi import Depends, FastAPI, Query
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.api.deps import session_id_param
from app.api.errors import (
    BodySizeLimit,
    CatchUnexpected,
    HttpError,
    register_error_handlers,
)
from app.domain.errors import DomainError
from app.main import create_app


# Body model for /echo
class Echo(BaseModel):
    n: int


# Tiny app whose routes raise the errors under test
def app_raising() -> FastAPI:
    app = FastAPI()

    # Raise a DomainError with the code from the path
    @app.get("/domain/{code}")
    def domain(code: str):
        raise DomainError(code, "rule broken")

    # Raise one of our own HTTP errors
    @app.get("/http")
    def http():
        raise HttpError(418, "TEAPOT", "short and stout")

    # Crash with a message that must not reach the client
    @app.get("/crash")
    def crash():
        raise RuntimeError("connection string postgres://secret@db")

    # Echo a validated body (unknown keys dropped)
    @app.post("/echo")
    def echo(body: Echo):
        return body

    # Accept only lower-case letters
    @app.get("/word")
    def word(q: str = Query(pattern="^[a-z]*$")):
        return q

    # Accept only UUID-shaped session ids
    @app.get("/sessions/{session_id}")
    def by_id(session_id=Depends(session_id_param)):
        return {"id": str(session_id)}

    register_error_handlers(app)
    app.add_middleware(CatchUnexpected)
    app.add_middleware(BodySizeLimit, max_bytes=1024)
    return app


# Test client for the error-raising app
@pytest.fixture(scope="module")
def client():
    return TestClient(app_raising())


# --- Mapping ---


# Domain codes become 409 unless they are the client's fault
@pytest.mark.parametrize(
    ("code", "status"),
    [
        ("NOT_ENOUGH_MOVES", 409),
        ("SESSION_LOCKED", 409),
        ("FORBIDDEN", 403),
        ("WRONG_CASE", 400),
    ],
)
def test_domain_codes(client, code, status):
    res = client.get(f"/domain/{code}")
    assert res.status_code == status
    assert res.json() == {"error": {"code": code, "message": "rule broken"}}


# Our own HTTP errors keep their status and code
def test_http_error_passes_through(client):
    res = client.get("/http")
    assert (res.status_code, res.json()["error"]["code"]) == (418, "TEAPOT")


# Unexpected errors: generic 500, logged without the token
def test_unexpected_error_is_generic(client, caplog):
    with caplog.at_level(logging.ERROR, logger="app"):
        res = client.get(
            "/crash", headers={"Authorization": "Bearer secret-token"}
        )
    assert res.status_code == 500
    assert res.json() == {
        "error": {"code": "INTERNAL", "message": "Something went wrong"}
    }
    assert "postgres" not in res.text
    assert "GET /crash failed: RuntimeError" in caplog.text
    assert "secret-token" not in caplog.text
    # The message can hold personal data (e.g. a database error naming
    # an email), so only the type and stack are logged (S20)
    assert "postgres://secret@db" not in caplog.text
    assert "test_errors.py" in caplog.text  # where it happened


# Unknown routes and wrong methods use the same JSON shape
def test_framework_errors(client):
    missing = client.get("/missing")
    assert (missing.status_code, missing.json()["error"]["code"]) == (
        404,
        "NOT_FOUND",
    )
    wrong = client.delete("/http")
    assert wrong.json()["error"]["code"] == "METHOD_NOT_ALLOWED"
    assert wrong.headers["allow"] == "GET"


# --- Bodies (S13) ---


# Malformed JSON is a 400
def test_malformed_json(client):
    res = client.post(
        "/echo",
        content=b"{not json",
        headers={"Content-Type": "application/json"},
    )
    assert (res.status_code, res.json()["error"]["code"]) == (
        400,
        "INVALID_JSON",
    )


# A body over the limit is a 413, by Content-Length or while streaming
def test_body_too_large(client):
    big = {"n": 1, "pad": "x" * 5000}
    res = client.post("/echo", json=big)
    assert (res.status_code, res.json()["error"]["code"]) == (
        413,
        "BODY_TOO_LARGE",
    )

    # No Content-Length: the limit applies while the body is read
    def chunks():
        yield b'{"n": 1, "pad": "'
        yield b"x" * 5000
        yield b'"}'

    streamed = client.post(
        "/echo",
        content=chunks(),
        headers={"Content-Type": "application/json"},
    )
    assert streamed.status_code == 413


# A body that does not match its model names the bad field
def test_invalid_body(client):
    res = client.post("/echo", json={"n": "one"})
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "INVALID_INPUT"
    assert res.json()["error"]["message"].startswith("n: ")


# A refused character gives plain words, never the regex
def test_pattern_message_is_plain(client):
    res = client.get("/word?q=a%00")
    assert res.status_code == 400
    assert res.json()["error"] == {
        "code": "INVALID_INPUT",
        "message": "query.q: Has characters or a format that isn't allowed",
    }


# Unknown keys (like a "role") are dropped, not trusted
def test_unknown_keys_ignored(client):
    assert client.post("/echo", json={"n": 1, "role": "admin"}).json() == {
        "n": 1
    }


# A malformed id is "not found", the same as a missing one
def test_malformed_id_is_404(client):
    bad = client.get("/sessions/123")
    assert (bad.status_code, bad.json()["error"]["message"]) == (
        404,
        "Session not found",
    )
    good = client.get("/sessions/22222222-2222-4222-8222-000000000001")
    assert good.status_code == 200


# --- App factory ---


# Without a database only /health is served
def test_health_only_without_database():
    client = TestClient(create_app())
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/cases").status_code == 404
