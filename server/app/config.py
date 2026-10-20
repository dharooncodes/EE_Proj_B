# Author:      Wajid Ali Saleem Chaudhry
# Description: Reads the API's settings from the environment once at
#              startup and fails fast when a required one is missing.

import os
from collections.abc import Mapping
from dataclasses import dataclass


# Where and how to check Supabase access tokens (S2)
@dataclass(frozen=True)
class AuthSettings:
    jwks_url: str
    issuer: str
    audience: str = "authenticated"


# Everything the server needs to start
@dataclass(frozen=True)
class Settings:
    database_url: str
    auth: AuthSettings


# Value of a required variable; raises so a misconfigured server never
# starts half-working
def _required(env: Mapping[str, str], name: str) -> str:
    value = env.get(name)
    if not value:
        raise RuntimeError(f"Missing environment variable {name}")
    return value


# Typed settings from the environment (tests pass their own mapping)
def load_settings(env: Mapping[str, str] = os.environ) -> Settings:
    supabase_url = _required(env, "SUPABASE_URL").rstrip("/")
    return Settings(
        database_url=_required(env, "DATABASE_URL"),
        auth=AuthSettings(
            jwks_url=f"{supabase_url}/auth/v1/.well-known/jwks.json",
            issuer=f"{supabase_url}/auth/v1",
        ),
    )
