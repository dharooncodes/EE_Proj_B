# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the clinical review rules (H6): month
#              arithmetic, overdue state, valid review dates and who
#              may record a review.

from dataclasses import replace
from datetime import date

import pytest

from app.domain.clinical_review import (
    add_months,
    assert_can_record_review,
    check_review_date,
    review_covers,
    review_due_on,
    review_state,
)
from app.domain.models import Actor, CaseForReview
from tests.domain.helpers import raises_domain

TODAY = date(2026, 11, 29)
UNI = "org-uni"
CASE = CaseForReview(
    id="case-1",
    organization_id=UNI,
    status="published",
    visibility="org",
    correct_category_id="cat-adr",
)

# --- Dates ---


# Month steps clamp to the month's end, like Postgres date + interval
@pytest.mark.parametrize(
    ("day", "months", "expected"),
    [
        (date(2026, 1, 15), 24, date(2028, 1, 15)),
        (date(2024, 2, 29), 24, date(2026, 2, 28)),
        (date(2026, 8, 31), 6, date(2027, 2, 28)),
        (date(2026, 11, 30), 1, date(2026, 12, 30)),
        (date(2026, 12, 31), 1, date(2027, 1, 31)),
    ],
)
def test_add_months(day, months, expected):
    assert add_months(day, months) == expected


# A review falls due exactly 24 months on
def test_review_due_on():
    assert review_due_on(date(2024, 11, 29)) == TODAY


# A review covers its own version and later saves that changed nothing
@pytest.mark.parametrize(
    ("reviewed", "content", "covers"),
    [(3, 3, True), (4, 3, True), (2, 3, False), (None, 1, False)],
)
def test_review_covers(reviewed, content, covers):
    assert review_covers(reviewed, content) is covers


# Missing, current until the due day, overdue from it
@pytest.mark.parametrize(
    ("reviewed_on", "state"),
    [
        (None, "missing"),
        (date(2026, 11, 1), "current"),
        (date(2024, 11, 30), "current"),
        (date(2024, 11, 29), "overdue"),
        (date(2020, 1, 1), "overdue"),
    ],
)
def test_review_state(reviewed_on, state):
    assert review_state(reviewed_on, True, TODAY) == state


# A review of older content is outdated, whether or not also overdue
@pytest.mark.parametrize("reviewed_on", [TODAY, date(2020, 1, 1)])
def test_review_state_outdated(reviewed_on):
    assert review_state(reviewed_on, False, TODAY) == "outdated"


# Today and the day of the last edit are both valid review dates
@pytest.mark.parametrize("reviewed_on", [TODAY, date(2026, 11, 20)])
def test_valid_review_dates(reviewed_on):
    check_review_date(reviewed_on, date(2026, 11, 20), TODAY)


# Future, pre-edit and overdue dates are refused
@pytest.mark.parametrize(
    ("reviewed_on", "changed_on", "code"),
    [
        (date(2026, 11, 30), date(2026, 11, 1), "REVIEW_DATE_FUTURE"),
        (date(2026, 11, 19), date(2026, 11, 20), "REVIEW_BEFORE_EDIT"),
        (date(2024, 11, 29), date(2024, 1, 1), "REVIEW_OVERDUE"),
    ],
)
def test_invalid_review_dates(reviewed_on, changed_on, code):
    with raises_domain(code):
        check_review_date(reviewed_on, changed_on, TODAY)


# --- Who may record ---


# Own-org authors and org admins, and internal admins anywhere
@pytest.mark.parametrize(
    "actor",
    [
        Actor("u1", "author", UNI),
        Actor("u2", "org_admin", UNI),
        Actor("u3", "admin", "org-internal"),
    ],
)
def test_staff_may_record(actor):
    assert_can_record_review(replace(CASE, status="draft"), actor)


# Admins may still record once the case is submitted or live
@pytest.mark.parametrize("status", ["in_review", "published"])
@pytest.mark.parametrize(
    "actor",
    [
        Actor("u2", "org_admin", UNI),
        Actor("u3", "admin", "org-internal"),
    ],
)
def test_admins_may_record_after_submit(actor, status):
    assert_can_record_review(replace(CASE, status=status), actor)


# An author's say over the review ends when the case is submitted
@pytest.mark.parametrize("status", ["in_review", "published"])
def test_author_locked_after_submit(status):
    with raises_domain("REVIEW_LOCKED"):
        assert_can_record_review(
            replace(CASE, status=status), Actor("u1", "author", UNI)
        )


# Players, and staff of another org, may not
@pytest.mark.parametrize(
    "actor",
    [
        Actor("u4", "player", UNI),
        Actor("u5", "author", "org-other"),
        Actor("u6", "org_admin", "org-other"),
    ],
)
def test_others_may_not_record(actor):
    with raises_domain("FORBIDDEN"):
        assert_can_record_review(CASE, actor)
