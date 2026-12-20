# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries the retention job runs as its own limited role
#              (retention_job): find accounts to warn or delete, mark
#              warnings, and call the app_private functions (S21).

from uuid import UUID

from psycopg import Connection
from psycopg.types.json import Jsonb

# Session advisory lock key for one run at a time (lock_admins uses
# 6021001). Session-level, because the job connection is autocommit.
RUN_LOCK_KEY = 6021002

# An account's own periods, from retention_policy and its university
_IDLE = "app_private.idle_days(organization_id)"
_NOTICE = "app_private.warn_days()"

# Columns the job may read (its column grants allow no others), plus
# the account's periods
_COLUMNS = (
    "id, email, display_name, role, last_active_at, retention_warned_at,"
    f" {_IDLE} as idle_days, {_NOTICE} as warn_days"
)

# Idle past the point where a warning is due
_WARN_DUE = (
    f"last_active_at < now() - make_interval(days => {_IDLE} - {_NOTICE})"
)


# Unwarned accounts idle past the warning point, longest idle first
def warn_candidates(conn: Connection, limit: int) -> list[dict]:
    return conn.execute(
        f"select {_COLUMNS} from users"
        " where retention_warned_at is null"
        f"   and {_WARN_DUE}"
        " order by last_active_at limit %s",
        [limit],
    ).fetchall()


# Warned accounts past their idle period whose notice has run out
def delete_candidates(conn: Connection, limit: int) -> list[dict]:
    return conn.execute(
        f"select {_COLUMNS} from users"
        " where retention_warned_at"
        f"       <= now() - make_interval(days => {_NOTICE})"
        f"   and last_active_at < now() - make_interval(days => {_IDLE})"
        " order by last_active_at limit %s",
        [limit],
    ).fetchall()


# How many internal admins exist (the last one is exempt)
def count_admins(conn: Connection) -> int:
    return conn.execute(
        "select count(*) as n from users where role = 'admin'"
    ).fetchone()["n"]


# Record a sent warning, unless the user came back meanwhile or their
# idle period changed (the email's date is then wrong, so the next run
# sends another). True if the mark was written.
def mark_warned(conn: Connection, user_id: UUID, idle_days: int) -> bool:
    return conn.execute(
        "select app_private.mark_warned(%s, %s::integer) as ok",
        [user_id, idle_days],
    ).fetchone()["ok"]


# Delete the account if the database still agrees it is due (S21)
def delete_inactive(conn: Connection, user_id: UUID) -> bool:
    return conn.execute(
        "select app_private.delete_inactive_account(%s) as ok", [user_id]
    ).fetchone()["ok"]


# Remove up to `limit` sign-ups that never made a profile
def purge_orphans(conn: Connection, limit: int) -> int:
    return conn.execute(
        "select app_private.purge_orphan_auth_users(%s) as n", [limit]
    ).fetchone()["n"]


# Drop auth audit rows past their period
def trim_audit(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_auth_audit() as n").fetchone()
    return row["n"]


# Drop audit_events rows past their period (H3)
def trim_audit_events(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_audit_events() as n").fetchone()
    return row["n"]


# Drop resolved reports past their period (H5)
def trim_case_reports(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_case_reports() as n").fetchone()
    return row["n"]


# Write one retention.run audit row holding this run's counts
def record_run(conn: Connection, counts: dict[str, int]) -> None:
    conn.execute("select app_private.record_retention_run(%s)", [Jsonb(counts)])


# Take the one-run-at-a-time lock without waiting; False if another run
# holds it
def try_run_lock(conn: Connection) -> bool:
    row = conn.execute(
        "select pg_try_advisory_lock(%s) as got", [RUN_LOCK_KEY]
    ).fetchone()
    return row["got"]


# Give the one-run-at-a-time lock back; False if this session didn't
# hold it (for example a pooled connection moved to another backend)
def release_run_lock(conn: Connection) -> bool:
    row = conn.execute(
        "select pg_advisory_unlock(%s) as freed", [RUN_LOCK_KEY]
    ).fetchone()
    return row["freed"]
