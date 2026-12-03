# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the accepted terms version (compliance C1)
#              and when a user must accept again (L1).

from pathlib import Path

import pytest

from app.domain.terms import (
    TERMS_VERSION,
    check_terms_version,
    needs_acceptance,
)
from tests.domain.helpers import raises_domain

SEED = Path(__file__).parents[3] / "supabase" / "seed.sql"


# The current version is accepted
def test_current_version():
    check_terms_version(TERMS_VERSION)


# Any other version means the user saw out-of-date text
def test_stale_version():
    with raises_domain("TERMS_CHANGED"):
        check_terms_version("2026-01-01")


# Current terms and an age at or over the minimum: nothing to ask
def test_up_to_date():
    assert not needs_acceptance(TERMS_VERSION, 16, 16)
    assert not needs_acceptance(TERMS_VERSION, 18, 16)


# Old or unrecorded terms, no age on record, or a raised minimum age
@pytest.mark.parametrize(
    ("version", "age", "minimum"),
    [
        ("2026-01-01", 16, 16),
        (None, 16, 16),
        (TERMS_VERSION, None, 16),
        (TERMS_VERSION, 16, 18),
    ],
)
def test_must_accept_again(version, age, minimum):
    assert needs_acceptance(version, age, minimum)


# The seed accounts are on the current terms, so a version bump that
# forgets seed.sql fails here, not as a locked-out local dev stack
def test_seed_uses_current_version():
    assert f"'{TERMS_VERSION}'" in SEED.read_text(encoding="utf-8")
