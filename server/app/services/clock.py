# Author:      Wajid Ali Saleem Chaudhry
# Description: The one clock the services use, so audit rows written
#              by different flows agree on the time zone.

from datetime import UTC, datetime


# Now, in UTC
def utc_now() -> datetime:
    return datetime.now(UTC)
