# Author:      Wajid Ali Saleem Chaudhry
# Description: Turns every error into a small JSON reply with a stable
#              code. Unexpected errors get a generic 500 and are logged
#              without tokens or request bodies (S20).

import logging
import traceback

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.logs import log_denial
from app.domain.errors import CaseProblemsError, DomainError

log = logging.getLogger("app")

# Statuses that mean a request was refused; each is logged (H19)
DENIED_STATUSES = (401, 403, 429)

# Requests bigger than this are refused (S13)
MAX_BODY_BYTES = 100 * 1024


# An error with an HTTP status the client is allowed to see
class HttpError(Exception):
    # Store status, machine-readable code, message and any extra
    # response headers (e.g. Retry-After)
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        headers: dict[str, str] | None = None,
    ):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers or {}


# The 404 used whenever a row is missing OR not the caller's — the two
# must look identical (S6, S7)
def not_found(what: str) -> HttpError:
    return HttpError(404, "NOT_FOUND", f"{what} not found")


# Domain codes that are the client's fault rather than a state
# conflict; everything else a rule refuses is a 409
DOMAIN_STATUS = {
    "FORBIDDEN": 403,
    "REVIEW_LOCKED": 403,
    "PUBLIC_NEEDS_ADMIN": 403,
    "PUBLIC_CONSENT_REQUIRED": 409,
    "LICENCE_REQUIRED": 400,
    "REVIEW_DATE_FUTURE": 400,
    "AGE_REQUIREMENT": 403,
    "WRONG_CASE": 400,
    "INVALID_ACTION_KIND": 400,
    "INVALID_CONFIDENCE": 400,
    # Authoring: a bad document or request, not a conflict
    "INVALID_CASE": 400,
    "UNKNOWN_ROW": 400,
    "NOTE_REQUIRED": 400,
    "ATTESTATION_REQUIRED": 400,
    "INVALID_ROLE": 400,
    "CASE_NOT_READY": 422,
    # Profile pictures
    "INVALID_IMAGE": 400,
    "IMAGE_TOO_LARGE": 413,
    # Deleting a university: the typed name didn't match
    "CONFIRMATION_MISMATCH": 400,
}

# Codes for framework errors (unknown route, wrong method, ...)
STATUS_CODES = {
    404: "NOT_FOUND",
    405: "METHOD_NOT_ALLOWED",
    413: "BODY_TOO_LARGE",
}


# The JSON body every error reply uses; problems (field + message
# pairs) say where a case document went wrong
def error_response(
    status: int,
    code: str,
    message: str,
    headers: dict | None = None,
    problems: list[dict] | None = None,
) -> JSONResponse:
    error = {"code": code, "message": message}
    if problems is not None:
        error["problems"] = problems
    return JSONResponse({"error": error}, status_code=status, headers=headers)


# --- Handlers ---


# Our own HTTP errors pass straight through. A 401 must name the auth
# scheme the client should use (RFC 9110 §15.5.2, RFC 6750 §3).
def _http_error(request: Request, error: HttpError) -> JSONResponse:
    if error.status in DENIED_STATUSES:
        log_denial(request.scope, error.status, error.code)
    headers = dict(error.headers)
    if error.status == 401:
        headers["WWW-Authenticate"] = "Bearer"
    return error_response(
        error.status, error.code, error.message, headers or None
    )


# --- Rate limits (S16) ---


# Message for a 429; the client shows it as is
def _rate_limited_message(retry_after: int) -> str:
    unit = "second" if retry_after == 1 else "seconds"
    return f"Too many requests — try again in {retry_after} {unit}."


# The 429 HttpError a route or dependency raises
def rate_limited(retry_after: int) -> HttpError:
    return HttpError(
        429,
        "RATE_LIMITED",
        _rate_limited_message(retry_after),
        {"Retry-After": str(retry_after)},
    )


# The same 429 as a ready response, for middleware
def rate_limited_response(retry_after: int) -> JSONResponse:
    return error_response(
        429,
        "RATE_LIMITED",
        _rate_limited_message(retry_after),
        {"Retry-After": str(retry_after)},
    )


# The 503 for a token that can't be checked because Supabase's keys
# can't be loaded, for middleware. Not a 401: the client would sign out.
def auth_unavailable_response(retry_after: int) -> JSONResponse:
    return error_response(
        503,
        "AUTH_UNAVAILABLE",
        "Sign-in can't be checked right now — try again shortly.",
        {"Retry-After": str(retry_after)},
    )


# A broken game or authoring rule -> 403 / 400 / 409 / 422
def _domain_error(request: Request, error: DomainError) -> JSONResponse:
    status = DOMAIN_STATUS.get(error.code, 409)
    if status in DENIED_STATUSES:
        log_denial(request.scope, status, error.code)
    problems = None
    if isinstance(error, CaseProblemsError):
        problems = [problem._asdict() for problem in error.problems]
    return error_response(status, error.code, error.message, None, problems)


# Body failed its pydantic model -> 400 naming the first bad field
def _validation_error(
    _request: Request, error: RequestValidationError
) -> JSONResponse:
    first = error.errors()[0]
    if first["type"] == "json_invalid":
        return error_response(
            400, "INVALID_JSON", "Request body is not valid JSON"
        )
    # Drop the leading "body" so the client sees its own field names
    path = [str(part) for part in first["loc"] if part != "body"]
    field = ".".join(path) or "body"
    message = first["msg"]
    # Pydantic's own message is the raw regex, which helps nobody
    if first["type"] == "string_pattern_mismatch":
        message = "Has characters or a format that isn't allowed"
    return error_response(400, "INVALID_INPUT", f"{field}: {message}")


# Framework errors (unknown route, 405, 413) in our JSON shape. Their
# headers are kept: a 405 must list the allowed methods (RFC 9110).
def _starlette_error(
    _request: Request, error: StarletteHTTPException
) -> JSONResponse:
    code = STATUS_CODES.get(error.status_code, "HTTP_ERROR")
    return error_response(
        error.status_code, code, str(error.detail), error.headers
    )


# Register the handlers above on the app
def register_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(HttpError, _http_error)
    app.add_exception_handler(DomainError, _domain_error)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(StarletteHTTPException, _starlette_error)


# --- Middleware ---


# Raised mid-read when a body without Content-Length grows too big.
# An HTTPException so FastAPI's body parsing passes it through as-is.
class BodyTooLarge(StarletteHTTPException):
    # Fixed 413 with a plain message
    def __init__(self):
        super().__init__(413, "Request body is too large")


# Refuse request bodies over MAX_BODY_BYTES (S13)
class BodySizeLimit:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp, max_bytes: int = MAX_BODY_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    # Reject early on Content-Length, otherwise count bytes as they come
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        length = dict(scope["headers"]).get(b"content-length", b"")
        if length.isdigit() and int(length) > self.max_bytes:
            response = error_response(
                413, "BODY_TOO_LARGE", "Request body is too large"
            )
            return await response(scope, receive, send)

        received = 0

        # receive() that stops once the body passes the limit
        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > self.max_bytes:
                raise BodyTooLarge()
            return message

        await self.app(scope, limited_receive, send)


# Where an error happened, one "file:line in function" per frame — no
# message and no source text, which can carry data
def _where(error: BaseException) -> str:
    return "\n".join(
        f"  {frame.filename}:{frame.lineno} in {frame.name}"
        for frame in traceback.extract_tb(error.__traceback__)
    )


# Last line of defence: anything unhandled becomes a generic 500. Logs
# method, path, error type and stack only — headers hold the token,
# bodies hold notes and error messages can hold personal data (S20).
class CatchUnexpected:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp):
        self.app = app

    # Run the app; on an unexpected error, log it and answer 500
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        started = False

        # send() that remembers whether a response has begun
        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception as error:
            # Type and stack only: the message itself can hold personal
            # data, e.g. a database error naming the email that clashed
            log.error(
                "%s %s failed: %s\n%s",
                scope["method"],
                scope["path"],
                type(error).__name__,
                _where(error),
            )
            if started:
                raise
            response = error_response(500, "INTERNAL", "Something went wrong")
            await response(scope, receive, send)
