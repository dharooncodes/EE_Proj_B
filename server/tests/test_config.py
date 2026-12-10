# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the API settings, chiefly the sign-up age
#              gate's MIN_AGE (compliance C2).

import pytest

from app.config import load_settings

ENV = {
    "SUPABASE_URL": "http://127.0.0.1:54321/",
    "DATABASE_URL": "postgresql://api@localhost/db",
}


# Defaults: no API docs, minimum age 18; the JWKS URL loses the slash
def test_settings_defaults():
    settings = load_settings(ENV)
    assert settings.min_age == 18
    assert settings.api_docs is False
    assert settings.auth.issuer == "http://127.0.0.1:54321/auth/v1"


# A deployment may raise the minimum age
def test_min_age_from_env():
    assert load_settings(ENV | {"MIN_AGE": " 18 "}).min_age == 18


# Below the floor of 13, or not a number, the server refuses to start
@pytest.mark.parametrize("value", ["12", "sixteen", ""])
def test_min_age_rejected(value):
    with pytest.raises(RuntimeError, match="MIN_AGE is invalid"):
        load_settings(ENV | {"MIN_AGE": value})
