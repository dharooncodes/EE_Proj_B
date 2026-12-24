# Author:      Wajid Ali Saleem Chaudhry
# Description: Builds the FastAPI app. create_app() takes its database
#              pool, token verifier and rate limiter from the caller so
#              tests can inject their own; build_app() is what uvicorn
#              runs.

from contextlib import asynccontextmanager

from fastapi import FastAPI
from psycopg_pool import ConnectionPool

from app.api.errors import (
    BodySizeLimit,
    CatchUnexpected,
    register_error_handlers,
)
from app.api.logs import RequestId, configure_logging
from app.api.ratelimit import RateLimiter
from app.api.routes import (
    admin,
    author,
    cases,
    leaderboard,
    me,
    org,
    reports,
    sessions,
)
from app.api.security import (
    AnonymousRateLimit,
    SecurityHeaders,
    install_access_log_filter,
)
from app.auth.tokens import TokenVerifier
from app.config import load_settings
from app.db.pool import create_pool
from app.domain.age import DEFAULT_MIN_AGE


# The app; without a pool and verifier only /health is served. With
# no limiter, rate limits are off (tests); build_app always passes one.
# docs serves /docs and /openapi.json (local development only).
def create_app(
    pool: ConnectionPool | None = None,
    verifier: TokenVerifier | None = None,
    lifespan=None,
    limiter: RateLimiter | None = None,
    docs: bool = False,
    min_age: int = DEFAULT_MIN_AGE,
) -> FastAPI:
    app = FastAPI(
        title="Diagnosis Unknown API",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs else None,
    )
    app.state.pool = pool
    app.state.verifier = verifier
    app.state.limiter = limiter or RateLimiter(enabled=False)
    app.state.min_age = min_age

    # Liveness check for CI, hosting and monitoring — no DB access.
    # async, so it answers even when every worker thread is busy.
    @app.get("/health")
    async def health():
        return {"status": "ok"}

    if pool is not None and verifier is not None:
        # Every route below needs a valid token (S2) and a profile (S3)
        app.include_router(me.router)
        app.include_router(cases.router)
        app.include_router(sessions.router)
        app.include_router(author.router)
        app.include_router(org.router)
        app.include_router(admin.router)
        app.include_router(reports.router)
        app.include_router(leaderboard.router)

    register_error_handlers(app)
    # The last one added runs first, so requests pass through, in order:
    # RequestId (one id on every log line and reply, H19) ->
    # SecurityHeaders (stamps every reply, S16) -> CatchUnexpected (any
    # crash below becomes a clean 500, S20) -> BodySizeLimit (413
    # before a body is read, S13) -> AnonymousRateLimit (verifies the
    # token; 429 for floods without one, S16) -> the routes
    app.add_middleware(AnonymousRateLimit)
    app.add_middleware(BodySizeLimit)
    app.add_middleware(CatchUnexpected)
    app.add_middleware(SecurityHeaders)
    app.add_middleware(RequestId)
    return app


# Entry point for uvicorn --factory: settings from the environment, a
# pool opened at startup and closed at shutdown
def build_app() -> FastAPI:
    settings = load_settings()
    pool = create_pool(settings.database_url)

    # Close the pool's connections when the server stops
    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        yield
        pool.close()

    install_access_log_filter()
    configure_logging()
    return create_app(
        pool,
        TokenVerifier(settings.auth),
        lifespan,
        limiter=RateLimiter(),
        docs=settings.api_docs,
        min_age=settings.min_age,
    )
