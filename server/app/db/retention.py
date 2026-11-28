# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries the retention job runs as its own limited role
#              (retention_job): find accounts to warn or delete, mark
#              warnings, and call the app_private functions (S21).

from uuid import UUID

from psycopg import Connection
from psycopg.types.json import Jsonb

from app.domain.retention import INACTIVE_DAYS, WARN_DAYS

# Columns the job may read (its column grants allow no others)
_COLUMNS = "id, email, display_name, role, last_active_at, retention_warned_at"


# Unwarned accounts idle past the warning point, longest idle first
def warn_candidates(conn: Connection, limit: int) -> list[dict]:
    return conn.execute(
        f"select {_COLUMNS} from users"
        " where retention_warned_at is null"
        "   and last_active_at < now() - make_interval(days => %s)"
        " order by last_active_at limit %s",
        [INACTIVE_DAYS - WARN_DAYS, limit],
    ).fetchall()


# Warned accounts idle for two years whose notice has run out
def delete_candidates(conn: Connection, limit: int) -> list[dict]:
    return conn.execute(
        f"select {_COLUMNS} from users"
        " where retention_warned_at <= now() - make_interval(days => %s)"
        "   and last_active_at < now() - make_interval(days => %s)"
        " order by last_active_at limit %s",
        [WARN_DAYS, INACTIVE_DAYS, limit],
    ).fetchall()


# How many internal admins exist (the last one is exempt)
def count_admins(conn: Connection) -> int:
    return conn.execute(
        "select count(*) as n from users where role = 'admin'"
    ).fetchone()["n"]


# Record a sent warning, unless the user came back meanwhile. True if
# the mark was written.
def mark_warned(conn: Connection, user_id: UUID) -> bool:
    cursor = conn.execute(
        "update users set retention_warned_at = now()"
        " where id = %s and retention_warned_at is null"
        "   and last_active_at < now() - make_interval(days => %s)",
        [user_id, INACTIVE_DAYS - WARN_DAYS],
    )
    return cursor.rowcount == 1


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


# Drop auth audit rows older than 90 days
def trim_audit(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_auth_audit() as n").fetchone()
    return row["n"]


# Drop audit_events rows older than a year (H3)
def trim_audit_events(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_audit_events() as n").fetchone()
    return row["n"]


# Drop reports resolved more than a year ago (H5)
def trim_case_reports(conn: Connection) -> int:
    row = conn.execute("select app_private.trim_case_reports() as n").fetchone()
    return row["n"]


# Write one retention.run audit row holding this run's counts
def record_run(conn: Connection, counts: dict[str, int]) -> None:
    conn.execute("select app_private.record_retention_run(%s)", [Jsonb(counts)])
