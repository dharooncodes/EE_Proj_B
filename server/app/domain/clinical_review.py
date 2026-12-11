# Author:      Wajid Ali Saleem Chaudhry
# Description: Clinical review rules (compliance H6): who may record a
#              case's review, which dates are valid, when publishing
#              needs one and when it is overdue (24 months).

import calendar
from datetime import date

from app.domain.errors import DomainError
from app.domain.models import Actor, CaseForReview

REVIEW_VALID_MONTHS = 24  # decision 26
REVIEW_ROLES = frozenset({"author", "org_admin", "admin"})


# date plus whole months, clamped to the month's last day (29 Feb ->
# 28 Feb), the same as Postgres date + interval
def add_months(day: date, months: int) -> date:
    index = day.month - 1 + months
    year, month = day.year + index // 12, index % 12 + 1
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last))


# The first day the review counts as overdue
def review_due_on(reviewed_on: date) -> date:
    return add_months(reviewed_on, REVIEW_VALID_MONTHS)


# "missing", "current" or "overdue", for the staff badge
def review_state(reviewed_on: date | None, today: date) -> str:
    if reviewed_on is None:
        return "missing"
    return "overdue" if today >= review_due_on(reviewed_on) else "current"


# Raise unless this date can stand as the review of content last
# changed on content_changed_on
def check_review_date(
    reviewed_on: date, content_changed_on: date, today: date
) -> None:
    if reviewed_on > today:
        raise DomainError(
            "REVIEW_DATE_FUTURE", "The review date can't be in the future"
        )
    if reviewed_on < content_changed_on:
        raise DomainError(
            "REVIEW_BEFORE_EDIT",
            "The case changed after this review; review it again",
        )
    if review_state(reviewed_on, today) == "overdue":
        raise DomainError(
            "REVIEW_OVERDUE",
            f"Reviews older than {REVIEW_VALID_MONTHS} months are overdue",
        )


# Raise unless the case's review lets it be published today
def check_publishable_review(case: CaseForReview, today: date) -> None:
    if case.clinical_reviewed_on is None:
        raise DomainError(
            "CLINICAL_REVIEW_REQUIRED",
            "Record who clinically reviewed the case first",
        )
    check_review_date(case.clinical_reviewed_on, case.content_changed_on, today)


# Raise unless this actor may record the case's review: staff of the
# owning org, or an internal admin for any case. Authors only while it
# is a draft; once submitted it takes an org_admin or admin.
def assert_can_record_review(case: CaseForReview, actor: Actor) -> None:
    if actor.role not in REVIEW_ROLES:
        raise DomainError("FORBIDDEN", "Only staff can record a review")
    if actor.role != "admin" and actor.organization_id != (
        case.organization_id
    ):
        raise DomainError("FORBIDDEN", "Case belongs to another org")
    if actor.role == "author" and case.status != "draft":
        raise DomainError(
            "REVIEW_LOCKED",
            "Once a case is submitted, only an admin can change its review",
        )
