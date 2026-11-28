# Author:      Wajid Ali Saleem Chaudhry
# Description: Writes and reads of case_reports (compliance H5). The
#              reporter's id never leaves this module (decision 22).

from datetime import datetime
from uuid import UUID

from psycopg import Connection

from app.db.cases import VISIBLE_CASE

# Reports the caller handles; mirrors domain.reports.handles_report.
# Needs %(role)s, %(org_id)s and the joins in QUEUE_FROM.
HANDLED = """
    ((%(role)s = 'org_admin' and c.organization_id = %(org_id)s)
     or (%(role)s = 'admin'
         and (c.visibility = 'public' or o.type = 'internal')))
"""

QUEUE_FROM = """
    case_reports r
    join cases c on c.id = r.case_id
    join organizations o on o.id = c.organization_id
"""

# What a handler sees: the report and its case, never the reporter
QUEUE_COLUMNS = """
    r.id, r.category, r.details, r.status, r.resolution_note,
    r.resolved_at, r.created_at, r.case_version,
    json_build_object('id', c.id, 'title', c.title) as case,
    json_build_object('id', o.id, 'name', o.name) as organization
"""


# The version of a case a player in org_id can see, or None when it is
# missing or hidden from them (the same 404 either way, S7)
def find_reportable_version(
    conn: Connection, case_id: UUID, org_id: UUID | None
) -> int | None:
    row = conn.execute(
        f"""
        select c.version from cases c
         where {VISIBLE_CASE} and c.id = %(case_id)s
        """,
        {"case_id": case_id, "org_id": org_id},
    ).fetchone()
    return row and row["version"]


# Store a new open report and return its id
def insert_report(
    conn: Connection,
    case_id: UUID,
    version: int,
    reporter_id: UUID,
    category: str,
    details: str,
) -> UUID:
    return conn.execute(
        """
        insert into case_reports (
          case_id, case_version, reporter_id, category, details
        ) values (%s, %s, %s, %s, %s)
        returning id
        """,
        [case_id, version, reporter_id, category, details],
    ).fetchone()["id"]


# A page of the reports role/org_id handle in one status, newest
# first, plus the total
def list_reports(
    conn: Connection,
    role: str,
    org_id: UUID | None,
    status: str,
    limit: int,
    offset: int,
) -> tuple[list[dict], int]:
    where = f"where {HANDLED} and r.status = %(status)s"
    params = {
        "role": role,
        "org_id": org_id,
        "status": status,
        "limit": limit,
        "offset": offset,
    }
    rows = conn.execute(
        f"""
        select {QUEUE_COLUMNS}
          from {QUEUE_FROM}
          {where}
         order by r.created_at desc, r.id
         limit %(limit)s offset %(offset)s
        """,
        params,
    ).fetchall()
    total = conn.execute(
        f"select count(*) as n from {QUEUE_FROM} {where}", params
    ).fetchone()["n"]
    return rows, total


# One report with what decides who handles it, locked for a status
# change; None when missing
def lock_report(conn: Connection, report_id: UUID) -> dict | None:
    return conn.execute(
        """
        select r.id, r.status, r.case_id, c.organization_id, c.visibility,
               o.type = 'internal' as internal_org
          from case_reports r
          join cases c on c.id = r.case_id
          join organizations o on o.id = c.organization_id
         where r.id = %s
           for update of r
        """,
        [report_id],
    ).fetchone()


# Mark a report resolved by user_id at `at`, with an optional note
def resolve(
    conn: Connection,
    report_id: UUID,
    user_id: UUID,
    note: str | None,
    at: datetime,
) -> None:
    conn.execute(
        """
        update case_reports
           set status = 'resolved', resolution_note = %s,
               resolved_by = %s, resolved_at = %s
         where id = %s
        """,
        [note, user_id, at, report_id],
    )


# Put a resolved report back in the open queue
def reopen(conn: Connection, report_id: UUID) -> None:
    conn.execute(
        """
        update case_reports
           set status = 'open', resolution_note = null,
               resolved_by = null, resolved_at = null
         where id = %s
        """,
        [report_id],
    )


# One handler-queue row by id (after a change)
def find_report(conn: Connection, report_id: UUID) -> dict:
    return conn.execute(
        f"select {QUEUE_COLUMNS} from {QUEUE_FROM} where r.id = %s",
        [report_id],
    ).fetchone()
