# Author:      Wajid Ali Saleem Chaudhry
# Description: Web hardening for the API (S16): security headers on
#              every response the app produces, the per-IP limit for
#              requests without a token, and the access-log filter that
#              keeps query strings and client IPs out of logs (S20).

import logging

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.api.errors import rate_limited_response
from app.api.ratelimit import ANONYMOUS, RateLimiter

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


# Limits requests that carry no token at all, per client IP. Requests
# with a token are limited per user once it is verified (deps), and a
# token that fails verification is counted per IP there.
class AnonymousRateLimit:
    # Wrap the next ASGI app
    def __init__(self, app: ASGIApp):
        self.app = app

    # Count the request; answer 429 once the IP is over its limit
    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        has_token = any(
            name == b"authorization" for name, _value in scope["headers"]
        )
        if not has_token:
            limiter: RateLimiter = scope["app"].state.limiter
            retry = limiter.hit(ANONYMOUS, client_ip(scope))
            if retry is not None:
                response = rate_limited_response(retry)
                return await response(scope, receive, send)
        await self.app(scope, receive, send)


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
