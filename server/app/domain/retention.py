# Author:      Wajid Ali Saleem Chaudhry
# Description: The account retention rule (S21): accounts left idle for
#              their retention period are deleted, after an email
#              warning. Pure — the job supplies the clock and periods.

from datetime import datetime, timedelta
from enum import Enum

# The periods live in the database (retention_policy and each
# university's override, H7). These mirror the floor and ceiling its
# check constraint enforces for an override.
IDLE_DAYS_MIN = 365
IDLE_DAYS_MAX = 2190

# No run warns or deletes more than this many accounts
RUN_CAP = 500


# What the retention job should do with one account
class RetentionStep(Enum):
    NONE = "none"
    WARN = "warn"
    DELETE = "delete"


# Next step for an account last active at `last_active`, warned at
# `warned_at` (None = not warned since it was last active), deleted
# after `idle_days` with `warn_days` notice. Exempt accounts (the last
# internal admin) are never touched.
def retention_step(
    now: datetime,
    last_active: datetime,
    warned_at: datetime | None,
    idle_days: int,
    warn_days: int,
    exempt: bool = False,
) -> RetentionStep:
    if exempt:
        return RetentionStep.NONE
    idle = now - last_active
    limit = timedelta(days=idle_days)
    notice = timedelta(days=warn_days)
    if warned_at is None:
        if idle > limit - notice:
            return RetentionStep.WARN
        return RetentionStep.NONE
    if idle > limit and now - warned_at >= notice:
        return RetentionStep.DELETE
    return RetentionStep.NONE


# The date a warning sent now promises: the end of the idle period,
# but never less than the full notice period away
def deletion_date(
    now: datetime, last_active: datetime, idle_days: int, warn_days: int
) -> datetime:
    return max(
        last_active + timedelta(days=idle_days),
        now + timedelta(days=warn_days),
    )
