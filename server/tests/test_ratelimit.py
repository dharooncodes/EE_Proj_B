# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the in-memory fixed-window rate limiter
#              (S16) with a fake clock — counting, window rollover,
#              Retry-After, separate keys and the fail-open key cap.

import pytest

from app.api.ratelimit import Limit, RateLimiter

PER_MINUTE = Limit("test", 3, 60)


# A clock the test moves by hand
class FakeClock:
    # Start at an arbitrary moment inside a window
    def __init__(self, now: float = 1_000_000.0):
        self.now = now

    # The current fake time
    def __call__(self) -> float:
        return self.now


# A fake clock starting 40 s into a minute
@pytest.fixture
def clock():
    return FakeClock()


# Up to the limit is fine; then Retry-After is the rest of the window
def test_allows_up_to_the_limit_then_says_when_to_retry(clock):
    limiter = RateLimiter(clock)
    assert [limiter.hit(PER_MINUTE, "u1") for _ in range(3)] == [None] * 3
    # 1,000,000 is 40 s into its minute: 20 s left
    assert limiter.hit(PER_MINUTE, "u1") == 20


# Retry-After never rounds down to zero
def test_retry_after_is_at_least_one_second(clock):
    clock.now = 1_000_019.5  # half a second before the window ends
    limiter = RateLimiter(clock)
    for _ in range(3):
        limiter.hit(PER_MINUTE, "u1")
    assert limiter.hit(PER_MINUTE, "u1") == 1


# Counts reset when the next window starts
def test_a_new_window_starts_fresh(clock):
    limiter = RateLimiter(clock)
    for _ in range(4):
        limiter.hit(PER_MINUTE, "u1")
    clock.now += 20
    assert limiter.hit(PER_MINUTE, "u1") is None


# Each user and each limit has its own count
def test_keys_and_limits_are_counted_separately(clock):
    limiter = RateLimiter(clock)
    other = Limit("other", 1, 60)
    for _ in range(3):
        limiter.hit(PER_MINUTE, "u1")
    assert limiter.hit(PER_MINUTE, "u2") is None
    assert limiter.hit(other, "u1") is None


# A full table lets new keys through but keeps limiting known ones
def test_full_table_fails_open_for_new_keys(clock):
    limiter = RateLimiter(clock, max_keys=2)
    one = Limit("one", 1, 60)
    limiter.hit(one, "a")
    limiter.hit(one, "b")
    # A third key doesn't fit: let it through rather than block it
    assert limiter.hit(one, "c") is None
    assert limiter.hit(one, "c") is None
    # Keys already counted are still limited
    assert limiter.hit(one, "a") == 20
    assert limiter.overflowed == 2


# A new window drops every old key at once
def test_rollover_empties_the_table(clock):
    limiter = RateLimiter(clock, max_keys=1)
    one = Limit("one", 1, 60)
    limiter.hit(one, "a")
    clock.now += 60
    limiter.hit(one, "b")
    assert limiter.hit(one, "b") == 60 - 40  # b is counted now


# Turned off (tests), nothing is ever limited
def test_disabled_limiter_never_limits(clock):
    limiter = RateLimiter(clock, enabled=False)
    assert all(limiter.hit(PER_MINUTE, "u1") is None for _ in range(10))


# A full table warns once per limit per window, not once per request
def test_full_table_warns_once_per_window(clock, caplog):
    limiter = RateLimiter(clock, max_keys=1)
    one = Limit("one", 5, 60)
    limiter.hit(one, "a")
    with caplog.at_level("WARNING", logger="app.ratelimit"):
        for key in ("b", "c", "d"):
            limiter.hit(one, key)
        assert len(caplog.records) == 1
        assert "limit=one" in caplog.records[0].getMessage()
        clock.now += 60
        limiter.hit(one, "a")
        limiter.hit(one, "b")
    assert len(caplog.records) == 3
    assert "let_through=3" in caplog.records[1].getMessage()
