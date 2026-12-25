# Author:      Wajid Ali Saleem Chaudhry
# Description: Authoring flows — create, save, delete, review and
#              preview cases. An author's org always comes from their
#              profile (S5); another org's case is a plain 404.

from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date
from uuid import UUID

from psycopg import Connection
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import audit
from app.db import authoring as db
from app.db.pool import transaction
from app.domain.audit import case_create_summary, case_save_summary
from app.domain.case_document import check_draft, check_ready, plan_save
from app.domain.case_status import (
    assert_can_give_public_consent,
    needs_public_consent,
    transition_case_status,
)
from app.domain.clinical_review import (
    assert_can_record_review,
    check_review_date,
    review_covers,
    review_due_on,
    review_state,
)
from app.domain.errors import DomainError
from app.domain.models import (
    ActionRow,
    Actor,
    CaseDocument,
    CaseForReview,
    HistoryRow,
    SymptomRow,
    TimelineRow,
    VitalRow,
)
from app.services.clock import utc_now

STATUSES = ("draft", "in_review", "published")

# Rows of each document list, built from a dict of their fields
ROW_TYPES = {
    "history": HistoryRow,
    "vitals": VitalRow,
    "timeline": TimelineRow,
    "actions": ActionRow,
    "symptoms": SymptomRow,
}

# --- Helpers ---


# Org whose cases user may see: None means every org (admins)
def scope_org(user: Actor) -> UUID | None:
    return None if user.role == "admin" else user.organization_id


# True if user may see a case owned by org_id
def _in_scope(user: Actor, org_id: UUID) -> bool:
    return user.role == "admin" or org_id == user.organization_id


# A document built from plain dicts (request body or database rows).
# Stored action ids become text, the form references are compared in.
def to_document(fields: dict, children: dict[str, list[dict]]) -> CaseDocument:
    lists = {
        name: tuple(row_type(**row) for row in children.get(name, []))
        for name, row_type in ROW_TYPES.items()
    }
    lists["symptoms"] = tuple(
        replace(row, revealed_by=str(row.revealed_by))
        if row.revealed_by is not None
        else row
        for row in lists["symptoms"]
    )
    case_fields = {field: fields[field] for field in db.CASE_FIELDS}
    return CaseDocument(**case_fields, **lists)


# The case as CaseForReview, for the lifecycle rules
def _for_review(row: dict) -> CaseForReview:
    return CaseForReview(
        id=row["id"],
        organization_id=row["organization_id"],
        status=row["status"],
        visibility=row["visibility"],
        correct_category_id=row["correct_category_id"],
        internal_org=row["internal_org"],
        public_consent=row["public_consent_at"] is not None,
        clinical_reviewed_on=row["clinical_reviewed_on"],
        content_changed_on=_utc_day(row),
        clinical_reviewed_version=row["clinical_reviewed_version"],
        content_version=row["content_version"],
    )


# The UTC day the case's content last changed
def _utc_day(row: dict) -> date:
    return row["content_changed_at"].astimezone(UTC).date()


# The clinical review's state for the staff badge (H6), and when it
# falls due
def _review_state(row: dict) -> dict:
    reviewed_on = row["clinical_reviewed_on"]
    covers = review_covers(
        row["clinical_reviewed_version"], row["content_version"]
    )
    return {
        "review_state": review_state(reviewed_on, covers, utc_now().date()),
        "review_due_on": review_due_on(reviewed_on) if reviewed_on else None,
    }


# True when fn() runs without a domain rule refusing it
def _permits(fn: Callable[[], object]) -> bool:
    try:
        fn()
    except DomainError:
        return False
    return True


# Statuses this user may move this case to right now (assuming they
# give the patient-information confirmation when it is asked for)
def _next_statuses(row: dict, user: Actor) -> list[str]:
    case = _for_review(row)
    return [
        status
        for status in STATUSES
        if status != row["status"]
        and _permits(
            lambda s=status: transition_case_status(
                case, s, user, utc_now(), attested=True
            )
        )
    ]


# The case row if user may see it, else the same 404 as a missing one
def _visible(row: dict | None, user: Actor) -> dict:
    if row is None or not _in_scope(user, row["organization_id"]):
        raise not_found("Case")
    return row


# Refuse a caller acting on an older version than the locked row's:
# they haven't seen what they would overwrite, submit or approve
def _check_seen(row: dict, version: int) -> None:
    if row["version"] != version:
        raise DomainError(
            "EDIT_CONFLICT",
            "This case has changed since you opened it. Check the latest"
            " version, then try again.",
        )


# 400 unless the document's discipline and answer exist
def _check_references(conn: Connection, doc: CaseDocument) -> None:
    if not db.discipline_exists(conn, doc.discipline_id):
        raise HttpError(400, "INVALID_INPUT", "disciplineId: unknown")
    if (
        doc.correct_category_id is not None
        and db.find_category(conn, doc.correct_category_id) is None
    ):
        raise HttpError(400, "INVALID_INPUT", "correctCategoryId: unknown")


# The stored document of a locked or fetched case row
def _stored_document(conn: Connection, row: dict) -> CaseDocument:
    return to_document(row, db.find_children(conn, row["id"]))


# --- Reads ---


# Cases user may author or review, optionally in one status
def list_cases(
    pool: ConnectionPool, user: Actor, status: str | None
) -> list[dict]:
    with pool.connection() as conn:
        rows = db.list_cases(conn, scope_org(user), status)
    return [row | _consent_state(row) | _review_state(row) for row in rows]


# Whether going public needs the university's approval (H4), so the
# review screens can say who acts next
def _consent_state(row: dict) -> dict:
    needed = needs_public_consent(row["visibility"], row["internal_org"])
    return {"needs_public_consent": needed}


# The full editor document of one case, answer included
def describe_case(pool: ConnectionPool, case_id: UUID, user: Actor) -> dict:
    with pool.connection() as conn:
        row = _visible(db.find_case(conn, case_id), user)
        children = db.find_children(conn, case_id)
    case = _for_review(row)
    can_consent = _permits(lambda: assert_can_give_public_consent(case, user))
    can_review = _permits(lambda: assert_can_record_review(case, user))
    return (
        row
        | children
        | _review_state(row)
        | {
            "next_statuses": _next_statuses(row, user),
            "can_give_public_consent": can_consent,
            "can_record_review": can_review,
        }
    )


# Status history of one case, oldest first
def case_history(
    pool: ConnectionPool, case_id: UUID, user: Actor
) -> list[dict]:
    with pool.connection() as conn:
        _visible(db.find_case(conn, case_id), user)
        return db.list_status_changes(conn, case_id, scope_org(user))


# The case as players will see it, every result unlocked, plus answer
def preview_case(pool: ConnectionPool, case_id: UUID, user: Actor) -> dict:
    with pool.connection() as conn:
        row = _visible(db.find_case(conn, case_id), user)
        children = db.find_children(conn, case_id)
        category = db.find_category(conn, row["correct_category_id"])
        discipline = conn.execute(
            "select slug, name from disciplines where id = %s",
            [row["discipline_id"]],
        ).fetchone()
    return (
        row
        | children
        | _consent_state(row)
        | _review_state(row)
        | {
            "discipline": discipline,
            "correct_category": category,
            "organization_name": row["organization"]["name"],
        }
    )


# --- Writes ---


# Create a draft in the caller's own org; returns its id
def create_case(pool: ConnectionPool, user: Actor, doc: CaseDocument) -> UUID:
    check_draft(doc)
    with transaction(pool) as conn:
        _check_references(conn, doc)
        case_id = db.insert_case(conn, user.organization_id, user.id, doc)
        empty = CaseDocument(**{f: getattr(doc, f) for f in db.CASE_FIELDS})
        db.apply_plan(conn, case_id, doc, plan_save(empty, doc, False))
        audit.record(
            conn,
            user.id,
            "case.create",
            "case",
            case_id,
            user.organization_id,
            case_create_summary(doc),
        )
    return case_id


# Save the whole document over a draft based on version. Refused if
# someone saved since (EDIT_CONFLICT), the case isn't a draft
# (CASE_LOCKED), or a played case would change (CASE_HAS_ATTEMPTS).
def save_case(
    pool: ConnectionPool,
    case_id: UUID,
    user: Actor,
    doc: CaseDocument,
    version: int,
) -> None:
    check_draft(doc)
    with transaction(pool) as conn:
        row = _visible(db.lock_case(conn, case_id), user)
        _check_seen(row, version)
        if row["status"] != "draft":
            raise DomainError("CASE_LOCKED", "Only drafts can be edited")
        _check_references(conn, doc)
        stored = _stored_document(conn, row)
        plan = plan_save(stored, doc, row["has_attempts"])
        summary = case_save_summary(stored, doc, version + 1)
        changed = bool(summary["fields"] or summary["sections"])
        db.update_case(conn, case_id, doc, changed)
        db.apply_plan(conn, case_id, doc, plan)
        audit.record(
            conn,
            user.id,
            "case.save",
            "case",
            case_id,
            row["organization_id"],
            summary,
        )


# Delete a draft nobody has ever played
def delete_case(pool: ConnectionPool, case_id: UUID, user: Actor) -> None:
    with transaction(pool) as conn:
        row = _visible(db.lock_case(conn, case_id), user)
        if row["status"] != "draft":
            raise DomainError("CASE_LOCKED", "Only drafts can be deleted")
        if row["has_attempts"]:
            raise DomainError(
                "CASE_HAS_ATTEMPTS", "Players have attempted this case"
            )
        db.delete_case(conn, case_id)
        audit.record(
            conn,
            user.id,
            "case.delete",
            "case",
            case_id,
            row["organization_id"],
            {"version": row["version"]},
        )


# Move a case along its lifecycle (S12). Submitting or publishing
# needs a complete case; sending one back needs a note for the author.
# version: the one the caller saw (EDIT_CONFLICT if it has changed).
def change_status(
    pool: ConnectionPool,
    case_id: UUID,
    user: Actor,
    version: int,
    to: str,
    note: str | None,
    attested: bool = False,
) -> None:
    with transaction(pool) as conn:
        row = _visible(db.lock_case(conn, case_id), user)
        _check_seen(row, version)
        _, change = transition_case_status(
            _for_review(row), to, user, utc_now(), attested
        )
        if (row["status"], to) == ("in_review", "draft") and not note:
            raise DomainError("NOTE_REQUIRED", "Tell the author what to change")
        if to in ("in_review", "published"):
            check_ready(_stored_document(conn, row))
        db.save_status_change(conn, change, note or None)
        # The note stays in case_status_changes; the log has no free text
        audit.record(
            conn,
            user.id,
            "case.status_change",
            "case",
            case_id,
            row["organization_id"],
            {
                "from": change.from_status,
                "to": change.to_status,
                "attestedNoPhi": change.attested_no_phi,
            },
        )


# The owning university's admin approves an in-review public case for
# the public library (H4), agreeing to the content licence in the
# terms. An internal admin can publish it only after this. version:
# the one the caller saw (EDIT_CONFLICT if it has changed).
def give_public_consent(
    pool: ConnectionPool,
    case_id: UUID,
    user: Actor,
    version: int,
    agreed: bool,
) -> None:
    with transaction(pool) as conn:
        row = _visible(db.lock_case(conn, case_id), user)
        _check_seen(row, version)
        assert_can_give_public_consent(_for_review(row), user)
        if not agreed:
            raise DomainError(
                "LICENCE_REQUIRED", "Agree to the content licence first"
            )
        db.save_public_consent(conn, case_id, user.id, utc_now())
        audit.record(
            conn,
            user.id,
            "case.public_consent",
            "case",
            case_id,
            row["organization_id"],
            {"version": row["version"]},
        )


# Record who clinically reviewed the case and when (H6). Authors only
# on drafts; admins in any status, so a published case can be
# re-reviewed without going back to draft. The date must cover the
# current content, and version must be the one the caller saw
# (EDIT_CONFLICT if it has changed).
def record_clinical_review(
    pool: ConnectionPool,
    case_id: UUID,
    user: Actor,
    version: int,
    name: str,
    credentials: str,
    reviewed_on: date,
) -> None:
    with transaction(pool) as conn:
        row = _visible(db.lock_case(conn, case_id), user)
        _check_seen(row, version)
        assert_can_record_review(_for_review(row), user)
        check_review_date(reviewed_on, _utc_day(row), utc_now().date())
        changed = [
            field
            for field, old, new in (
                ("clinicalReviewerName", row["clinical_reviewer_name"], name),
                (
                    "clinicalReviewerCredentials",
                    row["clinical_reviewer_credentials"],
                    credentials,
                ),
                (
                    "clinicalReviewedOn",
                    row["clinical_reviewed_on"],
                    reviewed_on,
                ),
            )
            if old != new
        ]
        db.save_clinical_review(
            conn, case_id, name, credentials, reviewed_on, version
        )
        # Field names only, never the reviewer's name (decision 30)
        audit.record(
            conn,
            user.id,
            "case.clinical_review",
            "case",
            case_id,
            row["organization_id"],
            {"fields": changed, "version": row["version"]},
        )
