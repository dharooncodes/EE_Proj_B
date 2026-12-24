# Author:      Wajid Ali Saleem Chaudhry
# Description: Web hardening for the API (S16): security headers on
#              every response the app produces, the per-IP limit for
#              requests without a token, and the access-log filter that
#              keeps query strings and client IPs out of logs (S20).

import logging
import re

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.errors import auth_unavailable_response, rate_limited_response
from app.api.logs import IDENTITY_KEY, log_denial
from app.api.ratelimit import ANONYMOUS, RateLimiter
from app.auth.tokens import (
    JWKS_RETRY_SECONDS,
    Identity,
    InvalidTokenError,
    KeysUnavailableError,
    TokenVerifier,
)

# "Bearer <token>"; the scheme name is case-insensitive (RFC 7235)
BEARER = re.compile(r"^Bearer ([A-Za-z0-9._~+/=-]+)$", re.IGNORECASE)

# The API only ever returns JSON: nothing may run, load or embed it.
# Cache-Control keeps personal data out of shared caches.
API_HEADERS = {
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cross-origin-resource-policy": "same-origin",
    "cache-control": "no-store",
}

# Swagger UI (local only, API_DOCS=1) loads scripts and styles, so the
# strict policy is left off its page
DOCS_PATHS = ("/docs", "/docs/oauth2-redirect")
HEALTH_PATH = "/health"  # liveness probe, exempt from limits


# The client's address as uvicorn reports it — already taken from
# X-Forwarded-For when the proxy is trusted (--forwarded-allow-ips)
def client_ip(scope: Scope) -> str:
    client = scope.get("client")
    return client[0] if client else "unknown"


# Adds API_HEADERS to every response passing through. Added last in
# create_app, so it is outermost and also covers the 413 and 500
# replies the other middleware send themselves.
class SecurityHeaders:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp):
        self.app = app

    # Set the headers as each response starts
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        is_docs = scope["path"] in DOCS_PATHS

        # send() that stamps the headers onto the response start
        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in API_HEADERS.items():
                    if is_docs and name == "content-security-policy":
                        continue
                    headers[name] = value
            await send(message)

        await self.app(scope, receive, send_with_headers)


# Verifies the bearer token once per request and keeps the result in
# scope["state"][IDENTITY_KEY] (None if missing or invalid) for
# current_identity. Every request without a valid token — no header,
# a malformed one, or a forged or expired token, on any path — counts
# against the client's IP (S16); valid ones are limited per user later.
# A token that can't be checked, because Supabase's keys can't be loaded,
# gets a 503 and isn't counted: its sender may well be signed in.
# /health is neither verified nor counted, so uptime probes from one
# address are never refused (M17).
class AnonymousRateLimit:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp):
        self.app = app

    # Verify, count if anonymous, answer 429 once the IP is over
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        if scope["path"] == HEALTH_PATH:
            scope.setdefault("state", {})[IDENTITY_KEY] = None
            return await self.app(scope, receive, send)
        # Valid tokens are verified even from an IP over its limit, so
        # junk from one machine can't lock out a campus sharing that
        # address. Forged tokens stay cheap: the key is cached and an
        # unknown kid refetches the JWKS at most every 30 s (M17), or
        # every JWKS_RETRY_SECONDS while fetches fail.
        try:
            identity = await _verified_identity(scope)
        except KeysUnavailableError:
            response = auth_unavailable_response(JWKS_RETRY_SECONDS)
            return await response(scope, receive, send)
        scope.setdefault("state", {})[IDENTITY_KEY] = identity
        if identity is None:
            limiter: RateLimiter = scope["app"].state.limiter
            retry = limiter.hit(ANONYMOUS, client_ip(scope))
            if retry is not None:
                log_denial(scope, 429, "RATE_LIMITED")
                response = rate_limited_response(retry)
                return await response(scope, receive, send)
        await self.app(scope, receive, send)


# The caller's identity from a valid bearer token, else None; raises
# KeysUnavailableError if it can't be checked. Run in a worker thread: a
# key lookup can mean a network call to Supabase.
async def _verified_identity(scope: Scope) -> Identity | None:
    verifier: TokenVerifier | None = scope["app"].state.verifier
    header = dict(scope["headers"]).get(b"authorization", b"")
    match = BEARER.match(header.decode("latin-1"))
    if verifier is None or not match:
        return None
    try:
        return await run_in_threadpool(verifier.verify_identity, match[1])
    except InvalidTokenError:
        return None


# uvicorn access-log filter: keeps method, path and status, but drops
# the query string (the admin user search carries email fragments) and
# the client IP (S20)
class AccessLogPrivacy(logging.Filter):
    # Rewrite the record's arguments; always keep the record
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        if isinstance(args, tuple) and len(args) == 5:
            _client, method, path, version, status = args
            path = str(path).split("?", 1)[0]
            record.args = ("-", method, path, version, status)
        return True


# Attach the filter to uvicorn's access logger (once)
def install_access_log_filter() -> None:
    access = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, AccessLogPrivacy) for f in access.filters):
        access.addFilter(AccessLogPrivacy())
