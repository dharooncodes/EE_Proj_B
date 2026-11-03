# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the account retention rule (S21) — when
#              an inactive account is warned, deleted or left alone,
#              and the deletion date a warning promises.

from datetime import UTC, datetime, timedelta

import pytest

from app.domain.retention import (
    INACTIVE_DAYS,
    WARN_DAYS,
    RetentionStep,
    deletion_date,
    retention_step,
)

NOW = datetime(2026, 11, 4, 12, tzinfo=UTC)
TICK = timedelta(seconds=1)


# A moment `days` days before NOW (fractions allowed)
def ago(days: float) -> datetime:
    return NOW - timedelta(days=days)


# The periods are the agreed two years and 30 days
def test_periods_are_two_years_and_thirty_days():
    assert (INACTIVE_DAYS, WARN_DAYS) == (730, 30)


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
    assert retention_step(NOW, last_active, warned_at) is step


# The last internal admin is never touched
def test_exempt_accounts_are_never_warned_or_deleted():
    assert retention_step(NOW, ago(900), None, exempt=True) is (
        RetentionStep.NONE
    )
    assert retention_step(NOW, ago(900), ago(60), exempt=True) is (
        RetentionStep.NONE
    )


# An early warning promises two years after last use
def test_deletion_date_is_two_years_after_last_activity():
    assert deletion_date(NOW, ago(650)) == ago(650) + timedelta(days=730)


# Warned on time: the date is exactly 30 days away
def test_deletion_date_on_time_warning_is_the_full_notice():
    # Warned the moment it crossed 700 days: both rules agree
    assert deletion_date(NOW, ago(700)) == NOW + timedelta(days=30)


# Warned late: still a full 30 days' notice
def test_deletion_date_gives_full_notice_when_warned_late():
    # The job was down: the account is already past two years
    assert deletion_date(NOW, ago(900)) == NOW + timedelta(days=30)
