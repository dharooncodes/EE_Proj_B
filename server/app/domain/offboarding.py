# Author:      Wajid Ali Saleem Chaudhry
# Description: Rules for deleting a university (compliance H2): the
#              admin must type its exact name, and only universities
#              can be deleted.

from app.domain.errors import DomainError


# Raise unless the typed name is the org's name exactly (surrounding
# spaces aside); case matters, so a near-miss can't delete the wrong org
def check_confirmation(typed: str, org_name: str) -> None:
    if typed.strip() != org_name:
        raise DomainError(
            "CONFIRMATION_MISMATCH",
            "Type the organisation's exact name to delete it",
        )


# Raise unless this org type may be deleted (never the internal org)
def check_deletable(org_type: str) -> None:
    if org_type != "university":
        raise DomainError(
            "PROTECTED_ORG", "The internal organisation can't be deleted"
        )
