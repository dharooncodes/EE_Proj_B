# Author:      Wajid Ali Saleem Chaudhry
# Description: In-memory fixed-window rate limits (S16) for the single
#              API process. Counters reset on restart (accepted risk);
#              each window's table is swapped out whole, so there is no
#              slow pruning pass under the lock.

import logging
import math
import threading
import time
from collections.abc import Callable
from typing import NamedTuple


# At most `max` requests per key in each `seconds`-long window
class Limit(NamedTuple):
    name: str
    max: int
    seconds: int


# Requests without a valid token, per client IP (only these, so a
# whole class behind one university IP isn't blocked once signed in)
ANONYMOUS = Limit("anonymous", 300, 60)
# Signed-in requests, per user
SIGNED_IN = Limit("signed_in", 120, 60)
# Writes (POST/PUT/PATCH/DELETE), per user — moves, notes and saves
WRITES = Limit("writes", 60, 60)
# Join-code guesses, per user
JOIN_CODES = Limit("join_codes", 10, 3600)
# Account deletions, per user
ACCOUNT_DELETES = Limit("account_deletes", 5, 3600)
# Profile picture uploads, per user
AVATAR_UPLOADS = Limit("avatar_uploads", 20, 3600)
# Personal data exports (H1), per user — each one reads every table
DATA_EXPORTS = Limit("data_exports", 5, 3600)
# University exports (H2), per internal admin — each reads a whole org
ORG_EXPORTS = Limit("org_exports", 10, 3600)

# Keys tracked per limit per window; past this, new keys get through
MAX_KEYS = 100_000

log = logging.getLogger("app.ratelimit")


# Counts requests per (limit, key) in the current fixed window
class RateLimiter:
    # clock returns seconds; enabled=False turns every check off
    def __init__(
        self,
        clock: Callable[[], float] = time.monotonic,
        max_keys: int = MAX_KEYS,
        enabled: bool = True,
    ):
        self._clock = clock
        self._max_keys = max_keys
        self.enabled = enabled
        self._lock = threading.Lock()
        # limit name -> (window number, key -> count)
        self._windows: dict[str, tuple[int, dict[str, int]]] = {}
        # New keys let through because a table was full
        self.overflowed = 0
        # limit name -> new keys let through in its current window
        self._let_through: dict[str, int] = {}
        # (limit name, window) pairs already warned about, so a flood
        # logs once per window rather than once per request
        self._warned: set[tuple[str, int]] = set()

    # Count one request; None if allowed, else seconds until the next
    # window (Retry-After)
    def hit(self, limit: Limit, key: str) -> int | None:
        if not self.enabled:
            return None
        now = self._clock()
        window = int(now // limit.seconds)
        with self._lock:
            current, counts = self._windows.get(limit.name, (None, {}))
            if current != window:
                skipped = self._let_through.pop(limit.name, 0)
                if skipped:
                    log.warning(
                        "rate limit window closed: limit=%s let_through=%d",
                        limit.name,
                        skipped,
                    )
                counts = {}
                self._windows[limit.name] = (window, counts)
                self._warned = {w for w in self._warned if w[0] != limit.name}
            if key not in counts and len(counts) >= self._max_keys:
                # Fail open: never block everyone because of a flood,
                # but say so — limits are off for new keys (M17)
                self.overflowed += 1
                self._let_through[limit.name] = (
                    self._let_through.get(limit.name, 0) + 1
                )
                if (limit.name, window) not in self._warned:
                    self._warned.add((limit.name, window))
                    log.warning(
                        "rate limit table full: limit=%s keys=%d;"
                        " new keys are not limited this window",
                        limit.name,
                        len(counts),
                    )
                return None
            counts[key] = counts.get(key, 0) + 1
            if counts[key] <= limit.max:
                return None
        ends = (window + 1) * limit.seconds
        return max(1, math.ceil(ends - now))
