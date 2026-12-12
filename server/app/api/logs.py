# Author:      Wajid Ali Saleem Chaudhry
# Description: Security logging for the API (H19): a request ID on every
#              log line of a request, and one line for each refusal
#              (401, 403, 429). Lines hold ids, method, path and status
#              only: no token, email, IP, query string or message (S20).

import logging
import re
import sys
import time
from contextvars import ContextVar
from urllib.parse import quote
from uuid import uuid4

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# --- Request ID ---

# Where the verified identity waits for current_identity
IDENTITY_KEY = "identity"

REQUEST_ID_HEADER = "x-request-id"

# An incoming id is kept only if it is short and plain, so a client
# can't inject odd characters into the logs
VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")

request_id: ContextVar[str] = ContextVar("request_id", default="-")

security_log = logging.getLogger("app.security")


# Sets the request ID for the request and echoes it as X-Request-ID.
# Added last in create_app, so it is outermost and every other
# middleware logs under the same id.
class RequestId:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp):
        self.app = app

    # Keep a plain incoming id or make one, then run the app
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        sent = (
            dict(scope["headers"])
            .get(REQUEST_ID_HEADER.encode(), b"")
            .decode("latin-1")
        )
        rid = sent if VALID_REQUEST_ID.fullmatch(sent) else uuid4().hex
        token = request_id.set(rid)

        # send() that stamps the id onto the response start
        async def send_with_id(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["x-request-id"] = rid
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        finally:
            request_id.reset(token)


# Copies the current request ID onto every log record
class RequestIdFilter(logging.Filter):
    # Always keep the record
    def filter(self, record: logging.LogRecord) -> bool:
        record.request_id = request_id.get()
        return True


# The stream handler configure_logging installs, so it can be found
class _AppHandler(logging.StreamHandler):
    pass


# Send the app's own logs to stderr with the request ID (once)
def configure_logging() -> None:
    app_log = logging.getLogger("app")
    if any(isinstance(h, _AppHandler) for h in app_log.handlers):
        return
    handler = _AppHandler(sys.stderr)
    # On the handler, not the logger: a logger's filters skip records
    # from its children (app.security, app.ratelimit)
    handler.addFilter(RequestIdFilter())
    handler.setFormatter(
        logging.Formatter(
            "%(asctime)s %(levelname)s %(name)s rid=%(request_id)s %(message)s"
        )
    )
    app_log.addHandler(handler)
    app_log.setLevel(logging.INFO)


# --- Refusals ---


# Seconds between 429 lines, so a flood logs a count, not every request
RATE_LOG_GAP = 1.0
_rate_state = {"last": -RATE_LOG_GAP, "skipped": 0}


# Log one refused request: status, error code, method, path (no query
# string, percent-encoded so it can't forge a line) and the user id when
# the token was valid. 429s are throttled and carry a suppressed count.
def log_denial(scope: Scope, status: int, code: str) -> None:
    extra = ""
    if status == 429:
        now = time.monotonic()
        if now - _rate_state["last"] < RATE_LOG_GAP:
            _rate_state["skipped"] += 1
            return
        extra = f" suppressed={_rate_state['skipped']}"
        _rate_state.update(last=now, skipped=0)
    identity = scope.get("state", {}).get(IDENTITY_KEY)
    security_log.info(
        "denied status=%d code=%s method=%s path=%s user=%s%s",
        status,
        code,
        scope.get("method", "-"),
        quote(scope.get("path", "-")),
        identity.id if identity else "-",
        extra,
    )
