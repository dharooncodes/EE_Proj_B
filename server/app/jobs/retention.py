# Author:      Wajid Ali Saleem Chaudhry
# Description: The daily retention job (S21): warn accounts nearing
#              the end of their idle period, delete those whose notice
#              has run out, purge abandoned sign-ups and old audit rows
#              and reports, then log the run's counts.
#              Run with `python -m app.jobs.retention [--dry-run]`.

import argparse
import logging
from datetime import datetime
from typing import NamedTuple

import psycopg
from psycopg import Connection
from psycopg.rows import dict_row

from app.config import load_job_settings
from app.db import retention as db
from app.domain.retention import (
    RUN_CAP,
    RetentionStep,
    deletion_date,
    retention_step,
)
from app.jobs.emails import warning_email
from app.jobs.mailer import Mailer, MailUnavailableError, SmtpMailer
from app.services.clock import utc_now

# Counts only: no emails, names or ids ever reach the log (S20)
log = logging.getLogger("app.jobs.retention")

# Give up sending for this run after this many connection failures in
# a row (the mail server is down; the rest are retried tomorrow)
MAX_CONNECTION_FAILURES = 3


# What one run did (or, in a dry run, would do)
class RunReport(NamedTuple):
    warned: int = 0
    warn_failed: int = 0
    deleted: int = 0
    exempt: int = 0
    orphans_purged: int = 0
    audit_trimmed: int = 0
    events_trimmed: int = 0
    reports_trimmed: int = 0
    dry_run: bool = False
    skipped: bool = False


# Is this account the last internal admin (never warned or deleted)?
def _exempt(row: dict, admins: int) -> bool:
    return row["role"] == "admin" and admins == 1


# Next step for one candidate row, under that account's own periods
def _step(now: datetime, row: dict) -> RetentionStep:
    return retention_step(
        now,
        row["last_active_at"],
        row["retention_warned_at"],
        row["idle_days"],
        row["warn_days"],
    )


# Send warnings, then mark them; a failed send leaves the account
# unmarked so the next run tries again. Returns (sent, failed, exempt).
def _warn(
    conn: Connection,
    mailer: Mailer,
    site_url: str,
    now: datetime,
    cap: int,
    dry_run: bool,
) -> tuple[int, int, int]:
    admins = db.count_admins(conn)
    sent = failed = exempt = down = 0
    for row in db.warn_candidates(conn, cap):
        if _exempt(row, admins):
            exempt += 1
            continue
        step = _step(now, row)
        if step is not RetentionStep.WARN:
            continue
        if dry_run:
            sent += 1
            continue
        deletion = deletion_date(
            now, row["last_active_at"], row["idle_days"], row["warn_days"]
        )
        subject, body = warning_email(
            row["display_name"], deletion, site_url, row["idle_days"]
        )
        try:
            mailer.send(row["email"], subject, body)
        except MailUnavailableError:
            failed += 1
            down += 1
            if down >= MAX_CONNECTION_FAILURES:
                log.warning("mail server unavailable; stopped sending")
                break
            continue
        except Exception as error:
            # The exception text can contain the address; log its type
            log.warning("warning email failed: %s", type(error).__name__)
            failed += 1
            continue
        down = 0
        if db.mark_warned(conn, row["id"], row["idle_days"]):
            sent += 1
    return sent, failed, exempt


# Delete accounts whose notice has run out; the database re-checks
# each one. Returns (deleted, exempt).
def _delete(
    conn: Connection, now: datetime, cap: int, dry_run: bool
) -> tuple[int, int]:
    admins = db.count_admins(conn)
    deleted = exempt = 0
    for row in db.delete_candidates(conn, cap):
        if _exempt(row, admins):
            exempt += 1
            continue
        step = _step(now, row)
        if step is not RetentionStep.DELETE:
            continue
        if dry_run or db.delete_inactive(conn, row["id"]):
            deleted += 1
    return deleted, exempt


# One full run. conn must be an autocommit connection as the
# retention_job role; nothing is written or sent when dry_run is set.
# A real run holds a session lock, so overlapping runs can't send
# duplicate warnings; the later one skips and reports skipped=True.
def run(
    conn: Connection,
    mailer: Mailer,
    site_url: str,
    now: datetime | None = None,
    dry_run: bool = False,
    cap: int = RUN_CAP,
) -> RunReport:
    if dry_run:
        return _run(conn, mailer, site_url, now, dry_run, cap)
    if not db.try_run_lock(conn):
        log.warning("retention run skipped: another run is in progress")
        return RunReport(skipped=True)
    try:
        return _run(conn, mailer, site_url, now, dry_run, cap)
    finally:
        _release_lock(conn)


# Free the run lock without hiding the run's own error. A lock that
# won't free would make every later run skip, so say so loudly.
def _release_lock(conn: Connection) -> None:
    try:
        freed = db.release_run_lock(conn)
    except psycopg.Error as error:
        log.warning("retention run lock not released: %s", type(error).__name__)
        return
    if not freed:
        log.warning("retention run lock was not held at release")


# The run itself, once the lock (if any) is held
def _run(
    conn: Connection,
    mailer: Mailer,
    site_url: str,
    now: datetime | None = None,
    dry_run: bool = False,
    cap: int = RUN_CAP,
) -> RunReport:
    now = now or utc_now()
    warned, warn_failed, warn_exempt = _warn(
        conn, mailer, site_url, now, cap, dry_run
    )
    deleted, delete_exempt = _delete(conn, now, cap, dry_run)
    orphans = audit = events = reports = 0
    if not dry_run:
        # Trim first, so the orphan purge has fewer audit rows to scan
        audit = db.trim_audit(conn)
        orphans = db.purge_orphans(conn, cap)
        events = db.trim_audit_events(conn)
        reports = db.trim_case_reports(conn)
    report = RunReport(
        warned=warned,
        warn_failed=warn_failed,
        deleted=deleted,
        exempt=warn_exempt + delete_exempt,
        orphans_purged=orphans,
        audit_trimmed=audit,
        events_trimmed=events,
        reports_trimmed=reports,
        dry_run=dry_run,
    )
    if not dry_run:
        # Counts only (H3): what the run removed, never who
        db.record_run(
            conn,
            {
                "warned": report.warned,
                "warnFailed": report.warn_failed,
                "deleted": report.deleted,
                "exempt": report.exempt,
                "orphansPurged": report.orphans_purged,
                "authAuditTrimmed": report.audit_trimmed,
                "auditTrimmed": report.events_trimmed,
                "caseReportsTrimmed": report.reports_trimmed,
            },
        )
    log.info(
        "retention run%s: warned=%d warn_failed=%d deleted=%d exempt=%d"
        " orphans_purged=%d audit_trimmed=%d events_trimmed=%d"
        " reports_trimmed=%d",
        " (dry run)" if dry_run else "",
        report.warned,
        report.warn_failed,
        report.deleted,
        report.exempt,
        report.orphans_purged,
        report.audit_trimmed,
        report.events_trimmed,
        report.reports_trimmed,
    )
    return report


# Command-line entry point; exit code 1 when any warning failed to
# send, so the scheduler can alert someone (a skipped run exits 0)
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.jobs.retention")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="report what would happen without sending or deleting",
    )
    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    settings = load_job_settings()
    with (
        psycopg.connect(
            settings.database_url, autocommit=True, row_factory=dict_row
        ) as conn,
        SmtpMailer(settings.mail) as mailer,
    ):
        report = run(conn, mailer, settings.site_url, dry_run=args.dry_run)
    return 1 if report.warn_failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
