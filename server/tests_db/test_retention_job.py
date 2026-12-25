# Author:      Wajid Ali Saleem Chaudhry
# Description: The retention job end to end against the local Supabase
#              stack, as its own retention_job login (S21): warnings,
#              deletions, the last-admin exemption, caps, dry runs,
#              failures that must not stop the run, the one-run-at-a-
#              time lock, log contents (S20) and a real Mailpit send.

import contextlib
import json
import logging
import time
import urllib.parse
import urllib.request

import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import MailSettings
from app.db import retention as db
from app.db.retention import RUN_LOCK_KEY
from app.jobs.mailer import MailUnavailableError, SmtpMailer
from app.jobs.retention import RunReport, run
from tests_db.helpers import IDLE_DAYS, JOB_URL, WARN_DAYS, email_for

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"
SITE = "https://diagnosis.example"

IDLE = "ffffffff-ffff-4fff-8fff-000000000001"
IDLE_TOO = "ffffffff-ffff-4fff-8fff-000000000002"
ACTIVE = "ffffffff-ffff-4fff-8fff-000000000003"
IDLE_MORE = [f"ffffffff-ffff-4fff-8fff-00000000001{n}" for n in range(4)]

MAILPIT_API = "http://127.0.0.1:54324/api/v1"
MAILPIT_SMTP = MailSettings(
    host="127.0.0.1",
    port=54325,
    sender="no-reply@diagnosis.test",
    starttls=False,
)

# --- Helpers ---


# Records what would have been emailed; can be told to fail
class FakeMailer:
    # Start with nothing sent
    def __init__(self, fail: bool = False):
        self.sent: list[tuple[str, str, str]] = []
        self.fail = fail

    # Record the email, or fail like a refused recipient would
    def send(self, to: str, subject: str, body: str) -> None:
        if self.fail:
            raise OSError(f"refused <{to}>")
        self.sent.append((to, subject, body))


# Autocommit connection as the job's own login
@pytest.fixture
def job_conn():
    with psycopg.connect(
        JOB_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Back-date an account: idle for `idle` days, warned `warned` days ago
# (None = never)
def set_activity(conn, user_id, idle, warned=None):
    conn.execute(
        "update users set last_active_at = now() - make_interval("
        "days => %s), retention_warned_at = case when %s::int is null"
        " then null else now() - make_interval(days => %s) end"
        " where id = %s",
        [idle, warned, warned or 0, user_id],
    )


# Account made through the committed fixture, then back-dated
def idle_account(committed, user_id, idle, warned=None, role="player"):
    org = None if role == "player" else INTERNAL_ORG_ID
    committed.account(user_id, role=role, org_id=org)
    set_activity(committed.conn, user_id, idle, warned)


# Is the account still there, and has it been warned?
def state(conn, user_id) -> tuple[bool, bool]:
    row = conn.execute(
        "select retention_warned_at is not null as warned from users"
        " where id = %s",
        [user_id],
    ).fetchone()
    return (row is not None, bool(row and row["warned"]))


# The test address make_account gives user_id
def email_of(user_id: str) -> str:
    return email_for(user_id)


WARN_AT = IDLE_DAYS - WARN_DAYS + 1  # just past the warning point
DUE = IDLE_DAYS + 1  # just past two years

# --- One run at a time ---


# A second connection holds the run lock until the block ends
@contextlib.contextmanager
def run_lock_held():
    with psycopg.connect(JOB_URL, autocommit=True) as other:
        other.execute("select pg_advisory_lock(%s)", [RUN_LOCK_KEY])
        yield


# While another run holds the lock, a run skips: nothing sent or marked
def test_a_second_run_skips_while_one_is_running(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    mailer = FakeMailer()
    start = committed.conn.execute("select clock_timestamp() as t").fetchone()[
        "t"
    ]

    with run_lock_held():
        report = run(job_conn, mailer, SITE)

    assert report == RunReport(skipped=True)
    assert mailer.sent == []
    assert state(committed.conn, IDLE) == (True, False)
    n = committed.conn.execute(
        "select count(*) as n from audit_events"
        " where occurred_at >= %s and action = 'retention.run'",
        [start],
    ).fetchone()["n"]
    assert n == 0


# Can another session take the run lock right now?
def lock_is_free() -> bool:
    with psycopg.connect(JOB_URL, autocommit=True) as other:
        return other.execute(
            "select pg_try_advisory_lock(%s)", [RUN_LOCK_KEY]
        ).fetchone()[0]


# A finished run gives the lock back
def test_a_run_releases_the_lock(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)

    assert run(job_conn, FakeMailer(), SITE).skipped is False
    assert lock_is_free()


# A run that fails still gives the lock back
def test_a_failed_run_releases_the_lock(job_conn, monkeypatch):
    # Stands in for the orphan purge
    def boom(conn, cap):
        raise RuntimeError("purge failed")

    monkeypatch.setattr(db, "purge_orphans", boom)

    with pytest.raises(RuntimeError):
        run(job_conn, FakeMailer(), SITE)
    assert lock_is_free()


# A dry run changes nothing, so it doesn't need the lock
def test_a_dry_run_ignores_the_lock(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)

    with run_lock_held():
        report = run(job_conn, FakeMailer(), SITE, dry_run=True)

    assert report.skipped is False
    assert report.warned == 1


# --- Warnings ---


# Warned once and recorded; the next run doesn't repeat it
def test_warns_once_and_marks_the_account(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    idle_account(committed, ACTIVE, 10)
    mailer = FakeMailer()

    report = run(job_conn, mailer, SITE)

    assert report.warned == 1
    ((to, subject, body),) = mailer.sent
    assert to == email_of(IDLE)
    assert "will be deleted on" in subject
    assert SITE in body
    assert state(committed.conn, IDLE) == (True, True)
    assert state(committed.conn, ACTIVE) == (True, False)

    # The next run doesn't warn again
    again = FakeMailer()
    assert run(job_conn, again, SITE).warned == 0
    assert again.sent == []


# Mail server down: give up after 3 tries instead of trying all 500
def test_stops_sending_when_the_mail_server_is_down(committed, job_conn):
    for user_id in IDLE_MORE:
        idle_account(committed, user_id, WARN_AT)

    # Mailer whose server never answers; counts the attempts
    class DownMailer:
        tries = 0

        # Fail like an unreachable server
        def send(self, to, subject, body):
            DownMailer.tries += 1
            raise MailUnavailableError("ConnectionRefusedError")

    report = run(job_conn, DownMailer(), SITE)
    assert DownMailer.tries == 3
    assert (report.warned, report.warn_failed) == (0, 3)


# A failed send is retried on the next run
def test_failed_send_leaves_the_account_unmarked(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    report = run(job_conn, FakeMailer(fail=True), SITE)
    assert (report.warned, report.warn_failed) == (0, 1)
    assert state(committed.conn, IDLE) == (True, False)


# No warning email for the last internal admin
def test_last_internal_admin_is_never_warned(committed, job_conn):
    conn = committed.conn
    set_activity(conn, ADMIN_ID, DUE + 100)
    try:
        mailer = FakeMailer()
        report = run(job_conn, mailer, SITE)
        assert mailer.sent == []
        assert report.exempt == 1
        assert state(conn, ADMIN_ID) == (True, False)
    finally:
        set_activity(conn, ADMIN_ID, 0)


# --- Deletions ---


# Deleted only after the full notice period
def test_deletes_after_the_notice_runs_out(committed, job_conn):
    idle_account(committed, IDLE, DUE, warned=WARN_DAYS + 1)
    idle_account(committed, IDLE_TOO, DUE, warned=WARN_DAYS - 1)
    report = run(job_conn, FakeMailer(), SITE)
    assert report.deleted == 1
    assert state(committed.conn, IDLE) == (False, False)
    assert state(committed.conn, IDLE_TOO) == (True, True)


# Signing in again cancels the deletion
def test_coming_back_cancels_the_warning(committed, job_conn):
    idle_account(committed, IDLE, DUE, warned=WARN_DAYS + 1)
    # What the API does when the user signs in again
    committed.conn.execute(
        "update users set last_active_at = now(),"
        " retention_warned_at = null where id = %s",
        [IDLE],
    )
    report = run(job_conn, FakeMailer(), SITE)
    assert (report.warned, report.deleted) == (0, 0)
    assert state(committed.conn, IDLE) == (True, False)


# However long idle, a warning always comes first
def test_unwarned_account_is_warned_not_deleted(committed, job_conn):
    # The job was down for months: warn first, whatever the idle time
    idle_account(committed, IDLE, DUE + 100)
    report = run(job_conn, FakeMailer(), SITE)
    assert (report.warned, report.deleted) == (1, 0)
    assert state(committed.conn, IDLE) == (True, True)


# --- Failures ---


# Make one of the job's queries fail in the database, for user_id only
# when given; sql decides how
def break_query(monkeypatch, name, user_id=None, sql="select 1 / 0"):
    real = getattr(db, name)

    # Stands in for the query
    def broken(conn, *args):
        if user_id is None or str(args[0]) == user_id:
            conn.execute(sql)
        return real(conn, *args)

    monkeypatch.setattr(db, name, broken)


# Summaries of the retention.run rows a test's runs wrote; removed after
@pytest.fixture
def recorded(committed):
    conn = committed.conn
    start = conn.execute("select clock_timestamp() as t").fetchone()["t"]
    where = "action = 'retention.run' and occurred_at >= %s"

    # Read them, oldest first
    def read() -> list[dict]:
        rows = conn.execute(
            f"select summary from audit_events where {where} order by id",
            [start],
        ).fetchall()
        return [row["summary"] for row in rows]

    yield read
    conn.execute(f"delete from audit_events where {where}", [start])


# One account that can't be deleted doesn't save the others, and is
# tried again next time
def test_one_failed_deletion_does_not_stop_the_run(
    committed, job_conn, monkeypatch, recorded, caplog
):
    # Longest idle first, so the failing account comes first
    idle_account(committed, IDLE, DUE + 5, warned=WARN_DAYS + 1)
    idle_account(committed, IDLE_TOO, DUE, warned=WARN_DAYS + 1)
    with monkeypatch.context() as patch:
        break_query(patch, "delete_inactive", IDLE)
        report = run(job_conn, FakeMailer(), SITE)

    assert (report.deleted, report.delete_failed) == (1, 1)
    assert report.failed
    assert state(committed.conn, IDLE) == (True, True)
    assert state(committed.conn, IDLE_TOO) == (False, False)
    (summary,) = recorded()
    assert (summary["deleted"], summary["deleteFailed"]) == (1, 1)
    # The type only: the message could hold personal data
    assert "account deletion failed: DivisionByZero" in caplog.text
    assert "division by zero" not in caplog.text

    again = run(job_conn, FakeMailer(), SITE)
    assert (again.deleted, again.failed) == (1, False)


# A warning that was sent but couldn't be marked counts as failed; the
# others are still sent
def test_one_failed_mark_does_not_stop_the_run(
    committed, job_conn, monkeypatch, recorded
):
    idle_account(committed, IDLE, WARN_AT + 5)
    idle_account(committed, IDLE_TOO, WARN_AT)
    break_query(monkeypatch, "mark_warned", IDLE)
    report = run(job_conn, FakeMailer(), SITE)
    assert (report.warned, report.warn_failed) == (1, 1)
    assert state(committed.conn, IDLE_TOO) == (True, True)
    assert recorded()[0]["warnFailed"] == 1


CLEAN_UP = [
    "trim_audit",
    "purge_orphans",
    "trim_audit_events",
    "trim_case_reports",
]


# Each clean-up step stands alone
@pytest.mark.parametrize("step", CLEAN_UP)
def test_one_failed_cleanup_does_not_stop_the_rest(
    job_conn, monkeypatch, recorded, step
):
    ran = []

    # Make a step note that it ran
    def note(name):
        real = getattr(db, name)
        monkeypatch.setattr(
            db, name, lambda *args: ran.append(name) or real(*args)
        )

    for name in CLEAN_UP:
        note(name)
    break_query(monkeypatch, step)
    report = run(job_conn, FakeMailer(), SITE)
    assert ran == [name for name in CLEAN_UP if name != step]
    assert report.cleanup_failed == 1
    assert report.failed
    assert recorded()[0]["cleanupFailed"] == 1


# A run cut short by an unexpected error still records what it did
def test_a_run_cut_short_is_still_recorded(
    committed, job_conn, monkeypatch, recorded
):
    idle_account(committed, IDLE, DUE, warned=WARN_DAYS + 1)

    # Stands in for the clean-up
    def boom(conn):
        raise RuntimeError("bug")

    monkeypatch.setattr(db, "trim_audit", boom)
    with pytest.raises(RuntimeError):
        run(job_conn, FakeMailer(), SITE)
    (summary,) = recorded()
    assert (summary["deleted"], summary["stoppedEarly"]) == (1, 1)


# A failed query for who is due stops the run, and the record says so
def test_a_failed_search_is_recorded_as_stopped(
    job_conn, monkeypatch, recorded
):
    break_query(monkeypatch, "delete_candidates")
    with pytest.raises(psycopg.errors.DivisionByZero):
        run(job_conn, FakeMailer(), SITE)
    assert recorded()[0]["stoppedEarly"] == 1


# A run whose audit row can't be written counts as failed
def test_an_unrecorded_run_counts_as_failed(job_conn, monkeypatch, recorded):
    break_query(monkeypatch, "record_run")
    report = run(job_conn, FakeMailer(), SITE)
    assert (report.cleanup_failed, report.failed) == (1, True)
    assert recorded() == []


# With the connection gone the run stops at once, says so in the log
# and fails
def test_a_lost_connection_stops_the_run(
    committed, job_conn, monkeypatch, recorded, caplog
):
    caplog.set_level(logging.INFO)
    idle_account(committed, IDLE, DUE + 5, warned=WARN_DAYS + 1)
    idle_account(committed, IDLE_TOO, DUE, warned=WARN_DAYS + 1)
    break_query(
        monkeypatch,
        "delete_inactive",
        IDLE,
        "select pg_terminate_backend(pg_backend_pid())",
    )
    with pytest.raises(psycopg.OperationalError):
        run(job_conn, FakeMailer(), SITE)
    assert state(committed.conn, IDLE_TOO) == (True, True)
    assert recorded() == []
    assert "retention run not recorded" in caplog.text
    assert "delete_failed=1" in caplog.text


# --- Caps, dry runs, housekeeping ---


# Each run stops at its cap, longest idle first
def test_each_run_is_capped(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    idle_account(committed, IDLE_TOO, WARN_AT + 1)
    mailer = FakeMailer()
    assert run(job_conn, mailer, SITE, cap=1).warned == 1
    # Longest idle first
    assert [to for to, _s, _b in mailer.sent] == [email_of(IDLE_TOO)]


# A dry run counts but sends, writes and deletes nothing
def test_dry_run_changes_nothing(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    idle_account(committed, IDLE_TOO, DUE, warned=WARN_DAYS + 1)
    committed.account(ACTIVE, profile=False, created_at="2020-01-01")
    mailer = FakeMailer()

    report = run(job_conn, mailer, SITE, dry_run=True)

    assert report == RunReport(warned=1, deleted=1, dry_run=True)
    assert mailer.sent == []
    assert state(committed.conn, IDLE) == (True, False)
    assert state(committed.conn, IDLE_TOO) == (True, True)
    orphan = committed.conn.execute(
        "select count(*) as n from auth.users where id = %s", [ACTIVE]
    ).fetchone()["n"]
    assert orphan == 1


# Abandoned sign-ups are purged
def test_purges_orphans_and_old_audit_rows(committed, job_conn):
    committed.account(ACTIVE, profile=False, created_at="2020-01-01")
    report = run(job_conn, FakeMailer(), SITE)
    assert report.orphans_purged >= 1
    gone = committed.conn.execute(
        "select count(*) as n from auth.users where id = %s", [ACTIVE]
    ).fetchone()["n"]
    assert gone == 0


# Audit rows past a year go; each real run logs its counts (H3)
def test_trims_audit_events_and_logs_the_run(committed, job_conn):
    conn = committed.conn
    old = conn.execute(
        "insert into audit_events (action, target_type, occurred_at)"
        " values ('case.save', 'case', now() - interval '366 days'),"
        "        ('case.save', 'case', now() - interval '364 days')"
        " returning id"
    ).fetchall()
    ids = [row["id"] for row in old]
    try:
        start = conn.execute("select clock_timestamp() as t").fetchone()["t"]
        report = run(job_conn, FakeMailer(), SITE)
        assert report.events_trimmed >= 1
        kept = conn.execute(
            "select id from audit_events where id = any(%s)", [ids]
        ).fetchall()
        assert [row["id"] for row in kept] == [ids[1]]
        (logged,) = conn.execute(
            "select actor_id, summary from audit_events"
            " where action = 'retention.run' and occurred_at >= %s",
            [start],
        ).fetchall()
        assert logged["actor_id"] is None
        assert logged["summary"]["auditTrimmed"] == report.events_trimmed
        assert set(logged["summary"]) == {
            "warned",
            "warnFailed",
            "deleted",
            "deleteFailed",
            "exempt",
            "orphansPurged",
            "authAuditTrimmed",
            "auditTrimmed",
            "caseReportsTrimmed",
            "cleanupFailed",
            "stoppedEarly",
        }
        assert logged["summary"]["stoppedEarly"] == 0
    finally:
        conn.execute(
            "delete from audit_events where id = any(%s)"
            " or action = 'retention.run'",
            [ids],
        )


# A dry run neither trims nor logs
def test_dry_run_writes_no_audit_row(committed, job_conn):
    conn = committed.conn
    start = conn.execute("select clock_timestamp() as t").fetchone()["t"]
    run(job_conn, FakeMailer(), SITE, dry_run=True)
    n = conn.execute(
        "select count(*) as n from audit_events where occurred_at >= %s",
        [start],
    ).fetchone()["n"]
    assert n == 0


# The job may only log whole-number counts under known keys
@pytest.mark.parametrize(
    "counts",
    ['{"email": 1}', '{"deleted": "a@b.c"}', '{"deleted": 1.5}', "[]"],
)
def test_run_record_rejects_anything_but_counts(job_conn, counts):
    with pytest.raises(psycopg.errors.InvalidParameterValue):
        job_conn.execute(
            "select app_private.record_retention_run(%s::jsonb)", [counts]
        )


# The job cannot touch audit_events directly
def test_job_has_no_direct_audit_access(job_conn):
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        job_conn.execute("select count(*) from audit_events")


# --- Logs (S20) ---


# Logs carry counts and error types, never addresses or ids
def test_logs_hold_counts_but_no_personal_data(committed, job_conn, caplog):
    idle_account(committed, IDLE, WARN_AT)
    idle_account(committed, IDLE_TOO, DUE, warned=WARN_DAYS + 1)
    caplog.set_level(logging.DEBUG)

    run(job_conn, FakeMailer(fail=True), SITE)
    run(job_conn, FakeMailer(), SITE)

    text = caplog.text
    assert "warn_failed=1" in text
    assert "OSError" in text
    for secret in (IDLE, IDLE_TOO, "@", "example.com"):
        assert secret not in text


# --- Real SMTP (local Mailpit) ---


# Messages Mailpit holds for this address
def mailpit_messages(address: str) -> list[dict]:
    query = urllib.parse.quote(f"to:{address}")
    url = f"{MAILPIT_API}/search?query={query}"
    with urllib.request.urlopen(url, timeout=5) as res:
        return json.load(res)["messages"]


# A real warning email arrives in local Mailpit
def test_warning_reaches_mailpit(committed, job_conn):
    idle_account(committed, IDLE, WARN_AT)
    with SmtpMailer(MAILPIT_SMTP) as mailer:
        assert run(job_conn, mailer, SITE).warned == 1

    address = email_of(IDLE)
    for _ in range(20):  # Mailpit indexes asynchronously
        messages = mailpit_messages(address)
        if messages:
            break
        time.sleep(0.1)
    (message,) = messages[-1:]
    assert message["Subject"].startswith(
        "Your Diagnosis Unknown account will be deleted on"
    )
    assert message["From"]["Name"] == "Diagnosis Unknown"
