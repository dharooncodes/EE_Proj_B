# Author:      Wajid Ali Saleem Chaudhry
# Description: Builds the FastAPI app. create_app() takes its database
#              pool and token verifier from the caller so tests can
#              inject their own; build_app() is what uvicorn runs.

from contextlib import asynccontextmanager

from fastapi import FastAPI
from psycopg_pool import ConnectionPool

from app.api.errors import (
    BodySizeLimit,
    CatchUnexpected,
    register_error_handlers,
)
from app.api.routes import admin, author, cases, me, org, sessions
from app.auth.tokens import TokenVerifier
from app.config import load_settings
from app.db.pool import create_pool


# The app; without a pool and verifier only /health is served
def create_app(
    pool: ConnectionPool | None = None,
    verifier: TokenVerifier | None = None,
    lifespan=None,
) -> FastAPI:
    app = FastAPI(title="Diagnosis Unknown API", lifespan=lifespan)
    app.state.pool = pool
    app.state.verifier = verifier

    # Liveness check for CI, hosting and monitoring — no DB access
    @app.get("/health")
    def health():
        return {"status": "ok"}

    if pool is not None and verifier is not None:
        # Every route below needs a valid token (S2) and a profile (S3)
        app.include_router(me.router)
        app.include_router(cases.router)
        app.include_router(sessions.router)
        app.include_router(author.router)
        app.include_router(org.router)
        app.include_router(admin.router)

    register_error_handlers(app)
    # Added last = runs first: size cap before anything reads a body
    app.add_middleware(CatchUnexpected)
    app.add_middleware(BodySizeLimit)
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

    return create_app(pool, TokenVerifier(settings.auth), lifespan)
