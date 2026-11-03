# Author:      Wajid Ali Saleem Chaudhry
# Description: The account retention rule (S21): accounts inactive for
#              two years are deleted, after an email warning at least
#              30 days before. Pure — the job supplies the clock.

from datetime import datetime, timedelta
from enum import Enum

# Days without activity before an account is deleted, and the notice a
# warning gives. The database functions in migration
# 20261104120000_account_deletion.sql use the same numbers (tested).
INACTIVE_DAYS = 730
WARN_DAYS = 30

# Sign-ups that never made a profile, and auth audit rows, are kept
# this long; and no run warns or deletes more than RUN_CAP accounts
ORPHAN_DAYS = 30
AUDIT_DAYS = 90
RUN_CAP = 500

_INACTIVE = timedelta(days=INACTIVE_DAYS)
_NOTICE = timedelta(days=WARN_DAYS)


# What the retention job should do with one account
class RetentionStep(Enum):
    NONE = "none"
    WARN = "warn"
    DELETE = "delete"


# Next step for an account last active at `last_active`, warned at
# `warned_at` (None = not warned since it was last active). Exempt
# accounts (the last internal admin) are never touched.
def retention_step(
    now: datetime,
    last_active: datetime,
    warned_at: datetime | None,
    exempt: bool = False,
) -> RetentionStep:
    if exempt:
        return RetentionStep.NONE
    idle = now - last_active
    if warned_at is None:
        if idle > _INACTIVE - _NOTICE:
            return RetentionStep.WARN
        return RetentionStep.NONE
    if idle > _INACTIVE and now - warned_at >= _NOTICE:
        return RetentionStep.DELETE
    return RetentionStep.NONE


# The date a warning sent now promises: two years after the last
# activity, but never less than the full notice period away
def deletion_date(now: datetime, last_active: datetime) -> datetime:
    return max(last_active + _INACTIVE, now + _NOTICE)
