# Author:      Wajid Ali Saleem Chaudhry
# Description: Report a problem with a case (compliance H5): players
#              file reports, the case's handlers resolve or reopen
#              them, and each status change is audited.

from uuid import UUID

from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import audit
from app.db import reports as db
from app.db.pool import transaction
from app.domain.models import Actor
from app.domain.reports import assert_can_move, handles_report
from app.services.clock import utc_now

REPORT_PAGE_SIZE = 50
DAILY_LIMIT_STATE = "DU005"  # case_reports_daily_limit trigger


# 409 for a second open report on one case by one player (decision 24)
def _already_open() -> HttpError:
    return HttpError(
        409,
        "REPORT_OPEN",
        "You already have an open report on this case",
    )


# File a report on a case the player can see; returns its id
def file_report(
    pool: ConnectionPool,
    user: Actor,
    case_id: UUID,
    category: str,
    details: str,
) -> UUID:
    try:
        with transaction(pool) as conn:
            version = db.find_reportable_version(
                conn, case_id, user.organization_id
            )
            if version is None:
                raise not_found("Case")
            return db.insert_report(
                conn, case_id, version, user.id, category, details
            )
    except pg_errors.UniqueViolation:
        raise _already_open() from None
    except pg_errors.Error as error:
        if error.sqlstate == DAILY_LIMIT_STATE:
            raise HttpError(
                429,
                "REPORT_LIMIT",
                "You have sent 10 reports today. Try again tomorrow.",
            ) from None
        raise


# One page of the caller's queue in one status, newest first
def queue(pool: ConnectionPool, user: Actor, status: str, page: int) -> dict:
    with pool.connection() as conn:
        rows, total = db.list_reports(
            conn,
            user.role,
            user.organization_id,
            status,
            REPORT_PAGE_SIZE,
            (page - 1) * REPORT_PAGE_SIZE,
        )
    return {
        "reports": rows,
        "total": total,
        "page": page,
        "page_size": REPORT_PAGE_SIZE,
    }


# Resolve (note optional) or reopen a report the caller handles, with
# an audit row; returns the report as the queue shows it. A report
# the caller doesn't handle is a 404, like a missing one.
def move(
    pool: ConnectionPool,
    user: Actor,
    report_id: UUID,
    to: str,
    note: str | None = None,
) -> dict:
    try:
        with transaction(pool) as conn:
            row = db.lock_report(conn, report_id)
            if row is None or not handles_report(
                user,
                row["organization_id"],
                row["visibility"],
                row["internal_org"],
            ):
                raise not_found("Report")
            assert_can_move(row["status"], to)
            if to == "resolved":
                db.resolve(conn, report_id, user.id, note, utc_now())
            else:
                db.reopen(conn, report_id)
            # The note stays on the report; the log has no free text
            audit.record(
                conn,
                user.id,
                "case_report." + ("resolve" if to == "resolved" else "reopen"),
                "case_report",
                report_id,
                row["organization_id"],
                {"caseId": str(row["case_id"])},
            )
            return db.find_report(conn, report_id)
    except pg_errors.UniqueViolation:
        # Reopening while the same player has a newer open report
        raise _already_open() from None
