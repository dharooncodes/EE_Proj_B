# Author:      Wajid Ali Saleem Chaudhry
# Description: Which version of the terms and privacy notice is current
#              (compliance C1), and when a user must accept it again
#              (L1). Sign-up must accept exactly this one.

from app.domain.errors import DomainError

# Bump with client/src/content/legal.js TERMS_VERSION whenever the
# privacy, terms, cookie or DPA page or the disclaimer changes, not
# the accessibility statement (signed-in users then accept again, L1).
# supabase/seed.sql names the same version for the seed accounts.
TERMS_VERSION = "2026-12-10-draft"


# Raise unless the user accepted the current version (a stale page
# showed them older text)
def check_terms_version(accepted: str) -> None:
    if accepted != TERMS_VERSION:
        raise DomainError(
            "TERMS_CHANGED",
            "The terms have changed. Reload the page and accept them again",
        )


# True when the user must accept again before using the app: the terms
# changed since they last accepted, or they never confirmed the
# current minimum age (older accounts, or the minimum was raised)
def needs_acceptance(
    terms_version: str | None,
    confirmed_min_age: int | None,
    min_age: int,
) -> bool:
    return (
        terms_version != TERMS_VERSION
        or confirmed_min_age is None
        or confirmed_min_age < min_age
    )
