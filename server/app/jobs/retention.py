# Author:      Wajid Ali Saleem Chaudhry
# Description: The daily retention job (S21): warn accounts nearing
#              the end of their idle period, delete those whose notice
#              has run out, purge abandoned sign-ups and old audit rows
#              and reports, then log the run's counts. One failed
#              account or clean-up step is counted and doesn't stop the
#              rest.
#              Run with `python -m app.jobs.retention [--dry-run]`.

import argparse
import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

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


# What one run did (or, in a dry run, would do); filled in as it goes,
# so a run that stops early still reports what it had done
@dataclass
class RunReport:
    warned: int = 0
    warn_failed: int = 0
    deleted: int = 0
    delete_failed: int = 0
    exempt: int = 0
    orphans_purged: int = 0
    audit_trimmed: int = 0
    events_trimmed: int = 0
    reports_trimmed: int = 0
    cleanup_failed: int = 0
    stopped_early: bool = False
    dry_run: bool = False
    skipped: bool = False

    # Did any part of the run go wrong?
    @property
    def failed(self) -> bool:
        return bool(
            self.warn_failed
            or self.delete_failed
            or self.cleanup_failed
            or self.stopped_early
        )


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


# Log a database error by type only (its text can hold personal data).
# With the connection gone nothing more can work, so raise it again.
def _note_error(conn: Connection, what: str, error: psycopg.Error) -> None:
    log.warning("%s failed: %s", what, type(error).__name__)
    if conn.closed:
        raise error


# Send warnings, then mark them; a failed send leaves the account
# unmarked so the next run tries again
def _warn(
    conn: Connection,
    mailer: Mailer,
    site_url: str,
    now: datetime,
    cap: int,
    report: RunReport,
) -> None:
    admins = db.count_admins(conn)
    down = 0
    for row in db.warn_candidates(conn, cap):
        if _exempt(row, admins):
            report.exempt += 1
            continue
        step = _step(now, row)
        if step is not RetentionStep.WARN:
            continue
        if report.dry_run:
            report.warned += 1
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
            report.warn_failed += 1
            down += 1
            if down >= MAX_CONNECTION_FAILURES:
                log.warning("mail server unavailable; stopped sending")
                break
            continue
        except Exception as error:
            # The exception text can contain the address; log its type
            log.warning("warning email failed: %s", type(error).__name__)
            report.warn_failed += 1
            continue
        down = 0
        try:
            if db.mark_warned(conn, row["id"], row["idle_days"]):
                report.warned += 1
        except psycopg.Error as error:
            report.warn_failed += 1
            _note_error(conn, "marking a warning", error)


# Delete accounts whose notice has run out; the database re-checks
# each one. An account that fails stays due, so the next run retries it.
def _delete(
    conn: Connection, now: datetime, cap: int, report: RunReport
) -> None:
    admins = db.count_admins(conn)
    for row in db.delete_candidates(conn, cap):
        if _exempt(row, admins):
            report.exempt += 1
            continue
        step = _step(now, row)
        if step is not RetentionStep.DELETE:
            continue
        try:
            if report.dry_run or db.delete_inactive(conn, row["id"]):
                report.deleted += 1
        except psycopg.Error as error:
            report.delete_failed += 1
            _note_error(conn, "account deletion", error)


# Purge abandoned sign-ups and old rows, each step on its own
def _clean_up(conn: Connection, cap: int, report: RunReport) -> None:
    # Run one step and return its count (0 if it failed)
    def attempt(what: str, step: Callable[[], int]) -> int:
        try:
            return step()
        except psycopg.Error as error:
            report.cleanup_failed += 1
            _note_error(conn, what, error)
            return 0

    # Trim first, so the orphan purge has fewer audit rows to scan
    report.audit_trimmed = attempt(
        "auth audit trim", lambda: db.trim_audit(conn)
    )
    report.orphans_purged = attempt(
        "orphan purge", lambda: db.purge_orphans(conn, cap)
    )
    report.events_trimmed = attempt(
        "audit trim", lambda: db.trim_audit_events(conn)
    )
    report.reports_trimmed = attempt(
        "case report trim", lambda: db.trim_case_reports(conn)
    )


# Write the run's audit row, counts only (H3): what the run removed,
# never who. A failure here is counted, not raised, so it can't hide
# the error that ended the run.
def _record(conn: Connection, report: RunReport) -> None:
    try:
        db.record_run(
            conn,
            {
                "warned": report.warned,
                "warnFailed": report.warn_failed,
                "deleted": report.deleted,
                "deleteFailed": report.delete_failed,
                "exempt": report.exempt,
                "orphansPurged": report.orphans_purged,
                "authAuditTrimmed": report.audit_trimmed,
                "auditTrimmed": report.events_trimmed,
                "caseReportsTrimmed": report.reports_trimmed,
                "cleanupFailed": report.cleanup_failed,
                "stoppedEarly": int(report.stopped_early),
            },
        )
    except psycopg.Error as error:
        report.cleanup_failed += 1
        log.error("retention run not recorded: %s", type(error).__name__)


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
    report = RunReport(dry_run=dry_run)
    try:
        _warn(conn, mailer, site_url, now, cap, report)
        _delete(conn, now, cap, report)
        if not dry_run:
            _clean_up(conn, cap, report)
    except BaseException:
        report.stopped_early = True
        raise
    finally:
        # Even when the run stops early: what it did must be on record
        if not dry_run:
            _record(conn, report)
        _log_report(report)
    return report


# One log line with the run's counts
def _log_report(report: RunReport) -> None:
    log.info(
        "retention run%s: warned=%d warn_failed=%d deleted=%d"
        " delete_failed=%d exempt=%d orphans_purged=%d audit_trimmed=%d"
        " events_trimmed=%d reports_trimmed=%d cleanup_failed=%d"
        " stopped_early=%d",
        " (dry run)" if report.dry_run else "",
        report.warned,
        report.warn_failed,
        report.deleted,
        report.delete_failed,
        report.exempt,
        report.orphans_purged,
        report.audit_trimmed,
        report.events_trimmed,
        report.reports_trimmed,
        report.cleanup_failed,
        report.stopped_early,
    )


# Command-line entry point; exit code 1 when any warning, deletion or
# clean-up step failed, so the scheduler can alert someone (a skipped
# run exits 0)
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
    return 1 if report.failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
