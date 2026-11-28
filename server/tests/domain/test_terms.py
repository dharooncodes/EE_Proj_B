# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the accepted terms version (compliance C1).

from app.domain.terms import TERMS_VERSION, check_terms_version
from tests.domain.helpers import raises_domain


# The current version is accepted
def test_current_version():
    check_terms_version(TERMS_VERSION)


# Any other version means the user saw out-of-date text
def test_stale_version():
    with raises_domain("TERMS_CHANGED"):
        check_terms_version("2026-01-01")
