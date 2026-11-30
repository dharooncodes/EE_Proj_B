# Author:      Wajid Ali Saleem Chaudhry
# Description: Which version of the terms and privacy notice is current
#              (compliance C1). Sign-up must accept exactly this one.

from app.domain.errors import DomainError

# Bump with client/src/content/legal.js TERMS_VERSION whenever the
# privacy, terms, cookie or DPA page or the disclaimer changes, not
# the accessibility statement (L1 will ask users to accept again)
TERMS_VERSION = "2026-11-30-draft"


# Raise unless the user accepted the current version (a stale page
# showed them older text)
def check_terms_version(accepted: str) -> None:
    if accepted != TERMS_VERSION:
        raise DomainError(
            "TERMS_CHANGED",
            "The terms have changed. Reload the page and accept them again",
        )
