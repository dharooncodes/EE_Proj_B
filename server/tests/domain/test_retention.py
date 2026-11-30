# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the account retention rule (S21) — when
#              an inactive account is warned, deleted or left alone,
#              and the deletion date a warning promises.

from datetime import UTC, datetime, timedelta

import pytest

from app.domain.retention import (
    IDLE_DAYS_MAX,
    IDLE_DAYS_MIN,
    RetentionStep,
    deletion_date,
    retention_step,
)

# The platform default periods (retention_policy)
IDLE = 730
NOTICE = 30

NOW = datetime(2026, 11, 4, 12, tzinfo=UTC)
TICK = timedelta(seconds=1)


# A moment `days` days before NOW (fractions allowed)
def ago(days: float) -> datetime:
    return NOW - timedelta(days=days)


# A university's own period stays within one to six years
def test_override_bounds_are_one_to_six_years():
    assert (IDLE_DAYS_MIN, IDLE_DAYS_MAX) == (365, 2190)


# Warn, delete or leave alone at each boundary
@pytest.mark.parametrize(
    ("last_active", "warned_at", "step"),
    [
        # Active accounts are left alone
        (ago(0), None, RetentionStep.NONE),
        (ago(700), None, RetentionStep.NONE),  # exactly at the line
        # Warned once past 700 days idle
        (ago(700) - TICK, None, RetentionStep.WARN),
        (ago(729), None, RetentionStep.WARN),
        # Never warned: a warning first, however long it has been
        (ago(900), None, RetentionStep.WARN),
        # Warned: deleted only after 730 days idle AND 30 days' notice
        (ago(730) - TICK, ago(30), RetentionStep.DELETE),
        (ago(800), ago(45), RetentionStep.DELETE),
        (ago(730), ago(30), RetentionStep.NONE),  # not yet past 730
        (ago(800), ago(30) + TICK, RetentionStep.NONE),  # notice short
        (ago(715), ago(15), RetentionStep.NONE),  # waiting out notice
    ],
)
def test_retention_step(last_active, warned_at, step):
    assert retention_step(NOW, last_active, warned_at, IDLE, NOTICE) is step


# The boundaries follow the account's own periods (H7)
@pytest.mark.parametrize(
    ("last_active", "warned_at", "step"),
    [
        (ago(335), None, RetentionStep.NONE),
        (ago(335) - TICK, None, RetentionStep.WARN),
        (ago(365) - TICK, ago(30), RetentionStep.DELETE),
        (ago(365), ago(30), RetentionStep.NONE),
    ],
)
def test_retention_step_uses_the_given_period(last_active, warned_at, step):
    assert retention_step(NOW, last_active, warned_at, 365, NOTICE) is step


# A longer notice moves both the warning and the deletion
def test_retention_step_uses_the_given_notice():
    assert retention_step(NOW, ago(671), None, IDLE, 60) is RetentionStep.WARN
    assert retention_step(NOW, ago(800), ago(59), IDLE, 60) is (
        RetentionStep.NONE
    )


# The last internal admin is never touched
def test_exempt_accounts_are_never_warned_or_deleted():
    for warned_at in (None, ago(60)):
        step = retention_step(
            NOW, ago(900), warned_at, IDLE, NOTICE, exempt=True
        )
        assert step is RetentionStep.NONE


# An early warning promises two years after last use
def test_deletion_date_is_two_years_after_last_activity():
    expected = ago(650) + timedelta(days=730)
    assert deletion_date(NOW, ago(650), IDLE, NOTICE) == expected


# A university's longer period moves the promised date out
def test_deletion_date_follows_the_given_period():
    expected = ago(1000) + timedelta(days=1095)
    assert deletion_date(NOW, ago(1000), 1095, NOTICE) == expected


# Warned on time: the date is exactly 30 days away
def test_deletion_date_on_time_warning_is_the_full_notice():
    # Warned the moment it crossed 700 days: both rules agree
    assert deletion_date(NOW, ago(700), IDLE, NOTICE) == NOW + timedelta(
        days=30
    )


# Warned late: still a full 30 days' notice
def test_deletion_date_gives_full_notice_when_warned_late():
    # The job was down: the account is already past two years
    assert deletion_date(NOW, ago(900), IDLE, NOTICE) == NOW + timedelta(
        days=30
    )
