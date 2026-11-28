# Author:      Wajid Ali Saleem Chaudhry
# Description: Who handles a player's report on a case (compliance H5,
#              decision 21) and what a resolve or reopen may do.

from app.domain.errors import DomainError
from app.domain.models import Actor, Id

# Roles that see a report queue at all
HANDLER_ROLES = ("org_admin", "admin")


# The owning university's org admins handle every report on its cases;
# internal admins handle public cases and the internal org's own.
# db.reports.HANDLED mirrors this for the queue query.
def handles_report(
    user: Actor, case_org_id: Id, visibility: str, internal_org: bool
) -> bool:
    if user.role == "org_admin":
        return case_org_id == user.organization_id
    if user.role == "admin":
        return visibility == "public" or internal_org
    return False


# A report moves open -> resolved -> open; anything else is a conflict
def assert_can_move(status: str, to: str) -> None:
    if status == to:
        raise DomainError(
            "REPORT_ALREADY_" + to.upper(), f"This report is already {to}"
        )
