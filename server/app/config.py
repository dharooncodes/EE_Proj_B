# Author:      Wajid Ali Saleem Chaudhry
# Description: Reads the API's and the retention job's settings from
#              the environment once at startup and fails fast when a
#              required one is missing.

import os
from collections.abc import Mapping
from dataclasses import dataclass

from app.domain.age import DEFAULT_MIN_AGE, valid_min_age


# Where and how to check Supabase access tokens (S2)
@dataclass(frozen=True)
class AuthSettings:
    jwks_url: str
    issuer: str
    audience: str = "authenticated"


# Everything the server needs to start. api_docs serves the
# interactive API docs — for local development only (API_DOCS=1).
# min_age is the sign-up age gate (MIN_AGE, default 16, never < 13).
@dataclass(frozen=True)
class Settings:
    database_url: str
    auth: AuthSettings
    api_docs: bool = False
    min_age: int = DEFAULT_MIN_AGE


# Value of a required variable; raises so a misconfigured server never
# starts half-working
def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name)
    if not value:
        raise RuntimeError(f"Missing environment variable {name}")
    return value


# MIN_AGE as a whole number at or above the floor; raises otherwise
def _min_age(env: Mapping[str, str]) -> int:
    raw = env.get("MIN_AGE", str(DEFAULT_MIN_AGE)).strip()
    try:
        return valid_min_age(int(raw))
    except ValueError as error:
        raise RuntimeError(f"MIN_AGE is invalid: {error}") from None


# Typed settings from the environment (tests pass their own mapping)
def load_settings(env: Mapping[str, str] = os.environ) -> Settings:
    supabase_url = _required(env, "SUPABASE_URL").rstrip("/")
    return Settings(
        database_url=_required(env, "DATABASE_URL"),
        auth=AuthSettings(
            jwks_url=f"{supabase_url}/auth/v1/.well-known/jwks.json",
            issuer=f"{supabase_url}/auth/v1",
        ),
        api_docs=env.get("API_DOCS") == "1",
        min_age=_min_age(env),
    )


# --- Retention job (S21) ---


# Where the retention job sends its warning emails from
@dataclass(frozen=True)
class MailSettings:
    host: str
    port: int
    sender: str
    user: str | None = None
    password: str | None = None
    # Upgrade to TLS before logging in (off only for local Mailpit)
    starttls: bool = True


# Everything the retention job needs. Its database URL is its own
# least-privilege login (retention_job), never the API's.
@dataclass(frozen=True)
class JobSettings:
    database_url: str
    site_url: str
    mail: MailSettings


# Typed job settings from the environment
def load_job_settings(env: Mapping[str, str] = os.environ) -> JobSettings:
    starttls = env.get("SMTP_STARTTLS", "true").strip().lower()
    if starttls not in ("true", "false"):
        raise RuntimeError("SMTP_STARTTLS must be true or false")
    return JobSettings(
        database_url=_required(env, "JOB_DATABASE_URL"),
        site_url=_required(env, "SITE_URL").rstrip("/"),
        mail=MailSettings(
            host=_required(env, "SMTP_HOST"),
            port=int(env.get("SMTP_PORT") or 587),
            sender=_required(env, "MAIL_FROM"),
            user=env.get("SMTP_USER") or None,
            password=env.get("SMTP_PASSWORD") or None,
            starttls=starttls == "true",
        ),
    )
