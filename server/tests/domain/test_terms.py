# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the accepted terms version (compliance C1)
#              and when a user must accept again (L1).

import re
from pathlib import Path

import pytest

from app.domain.terms import (
    TERMS_VERSION,
    check_terms_version,
    needs_acceptance,
)
from tests.domain.helpers import raises_domain

ROOT = Path(__file__).parents[3]
SEED = ROOT / "supabase" / "seed.sql"
LEGAL = ROOT / "client" / "src" / "content" / "legal.js"


# The current version is accepted
def test_current_version():
    check_terms_version(TERMS_VERSION)


# Any other version means the user saw out-of-date text
def test_stale_version():
    with raises_domain("TERMS_CHANGED"):
        check_terms_version("2026-01-01")


# Current terms and an age at or over the minimum: nothing to ask
def test_up_to_date():
    assert not needs_acceptance(TERMS_VERSION, 18, 18)
    assert not needs_acceptance(TERMS_VERSION, 21, 18)


# Old or unrecorded terms, no age on record, or a raised minimum age
@pytest.mark.parametrize(
    ("version", "age", "minimum"),
    [
        ("2026-01-01", 18, 18),
        (None, 18, 18),
        (TERMS_VERSION, None, 18),
        (TERMS_VERSION, 18, 21),
    ],
)
def test_must_accept_again(version, age, minimum):
    assert needs_acceptance(version, age, minimum)


# The seed accounts are on the current terms, so a version bump that
# forgets seed.sql fails here, not as a locked-out local dev stack
def test_seed_uses_current_version():
    assert f"'{TERMS_VERSION}'" in SEED.read_text(encoding="utf-8")


# The pages show, and sign-up sends, the version the API accepts
def test_client_uses_current_version():
    source = LEGAL.read_text(encoding="utf-8")
    found = re.findall(
        r"""^export const TERMS_VERSION = ["'](.+?)["']""", source, re.M
    )
    assert found == [TERMS_VERSION]
