# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the university deletion rules
#              (compliance H2).

import pytest

from app.domain.offboarding import check_confirmation, check_deletable
from tests.domain.helpers import raises_domain


# The exact name is accepted, with surrounding spaces ignored
@pytest.mark.parametrize("typed", ["Uni A", "  Uni A  "])
def test_confirmation_matches(typed):
    check_confirmation(typed, "Uni A")


# Wrong case, a near-miss or an empty box never confirms
@pytest.mark.parametrize("typed", ["uni a", "Uni", "Uni B", ""])
def test_confirmation_mismatch(typed):
    with raises_domain("CONFIRMATION_MISMATCH"):
        check_confirmation(typed, "Uni A")


# A university can be deleted
def test_university_deletable():
    check_deletable("university")


# The internal org is protected
def test_internal_protected():
    with raises_domain("PROTECTED_ORG"):
        check_deletable("internal")
