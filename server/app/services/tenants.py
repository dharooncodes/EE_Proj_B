# Author:      Wajid Ali Saleem Chaudhry
# Description: University offboarding (compliance H2) — the export an
#              internal admin hands back to the university, and the
#              deletion of the org with its cases and members.

from collections import defaultdict
from uuid import UUID

from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import audit, authoring
from app.db import tenants as db
from app.db.pool import transaction
from app.domain.errors import DomainError
from app.domain.models import Actor
from app.domain.offboarding import check_confirmation, check_deletable
from app.services.clock import utc_now

# Shown at the top of the file so the university can read it alone
ABOUT = [
    "What Diagnosis Unknown holds for this university as of"
    " exportedAt: its members, its cases in the editor's format with"
    " the problems reported on them, and the attempts its members made"
    " while they belonged to it, on its cases and the public library.",
    "Attempts a member started before joining, or between leaving and"
    " rejoining, are left out. So are all attempts by a member with no"
    " joinedAt, because we have no record of when they joined, and"
    " attempts on a case another university now keeps to itself.",
    "A null case title or move label means another university has"
    " withdrawn that case from the public library.",
    "Any other plays of its cases appear only as counts in outsidePlays.",
    "Problem reports don't say who sent them.",
    "Status changes and case authors name a member id only; changes by"
    " our internal reviewers show changedBy as null.",
]

# --- Helpers ---


# Rows grouped into lists by the id in column `key`, which is dropped
def _by(key: str, rows: list[dict]) -> dict[UUID, list[dict]]:
    grouped: dict[UUID, list[dict]] = defaultdict(list)
    for row in rows:
        grouped[row.pop(key)].append(row)
    return grouped


# One attempt with its moves, answer, notes and questions
def _attempt(row: dict, actions, notes, questions) -> dict:
    submission = None
    if row["submitted_at"] is not None:
        submission = {
            "answer": row["answer"],
            "confidence": row["confidence_level"],
            "is_correct": row["is_correct"],
            "score_delta": row["score_delta"],
            "submitted_at": row["submitted_at"],
        }
    return {
        **row,
        "case": {"id": row["case_id"], "title": row["case_title"]},
        "actions": actions.get(row["id"], []),
        "submission": submission,
        "notes": notes.get(row["id"], []),
        "questions": questions.get(row["id"], []),
    }


# One case as the editor's document plus its history and reports
def _case(conn, org_id: UUID, row: dict, reports: list[dict]) -> dict:
    case = authoring.find_case(conn, row["id"])
    return {
        **case,
        **authoring.find_children(conn, row["id"]),
        "created_at": row["created_at"],
        "created_by": row["created_by"],
        "status_changes": db.find_status_changes(conn, org_id, row["id"]),
        "reports": reports,
    }


# --- Export ---


# What is held for the university org_id, shaped as OrgExport; a
# 404 for a missing org. Recorded in the audit log, with counts only,
# in the same transaction (H19).
def export_org(pool: ConnectionPool, org_id: UUID, actor_id: UUID) -> dict:
    with transaction(pool) as conn:
        # One snapshot, so members, cases and attempts agree
        conn.execute("set transaction isolation level repeatable read")
        org = db.find_org(conn, org_id)
        if org is None:
            raise not_found("Organisation")
        members = db.find_members(conn, org_id)
        reports = _by("case_id", db.find_case_reports(conn, org_id))
        cases = [
            _case(conn, org_id, row, reports.get(row["id"], []))
            for row in db.find_cases(conn, org_id)
        ]
        attempts = db.find_member_attempts(conn, org_id)
        actions = _by("session_id", db.find_member_actions(conn, org_id))
        notes = _by("session_id", db.find_member_notes(conn, org_id))
        questions = _by("session_id", db.find_member_questions(conn, org_id))
        outside = db.find_outside_plays(conn, org_id)
        audit.record(
            conn,
            actor_id,
            "org.export",
            "organization",
            org_id,
            org_id,
            {
                "members": len(members),
                "cases": len(cases),
                "attempts": len(attempts),
            },
        )
    return {
        "exported_at": utc_now(),
        "about": ABOUT,
        "organization": org,
        "members": members,
        "cases": cases,
        "attempts": [
            _attempt(row, actions, notes, questions) for row in attempts
        ],
        "outside_plays": [
            {
                "case": {"id": row["case_id"], "title": row["case_title"]},
                "attempts": row["attempts"],
                "players": row["players"],
            }
            for row in outside
        ],
    }


# --- Deletion ---


# Delete the university org_id for good once the admin typed its exact
# name; returns the summary also written to audit_events
def delete_org(
    pool: ConnectionPool, user: Actor, org_id: UUID, typed_name: str
) -> dict:
    try:
        with transaction(pool) as conn:
            org = db.find_org(conn, org_id, lock=True)
            if org is None:
                raise not_found("Organisation")
            check_deletable(org["type"])
            check_confirmation(typed_name, org["name"])
            return db.delete_org(conn, org_id, user.id)
    except pg_errors.Error as error:
        # The function re-checks everything; map its refusals
        if error.sqlstate == db.PROTECTED_ORG_STATE:
            raise DomainError(
                "PROTECTED_ORG", "The internal organisation can't be deleted"
            ) from None
        if error.sqlstate == db.MISSING_ORG_STATE:
            raise not_found("Organisation") from None
        if error.sqlstate == db.NOT_ADMIN_STATE:
            raise HttpError(403, "FORBIDDEN", "Internal admins only") from None
        raise
