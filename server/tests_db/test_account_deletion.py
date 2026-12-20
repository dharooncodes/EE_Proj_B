# Author:      Wajid Ali Saleem Chaudhry
# Description: Database tests for Phase 6 account deletion and
#              retention (S21): the app_private functions, their
#              grants, the activity columns and the retention_job role.

import threading

import psycopg
import pytest
from psycopg.rows import dict_row

from tests_db.helpers import (
    ADMIN_URL,
    API_URL,
    AUTH_AUDIT_DAYS,
    IDLE_DAYS,
    JOB_URL,
    TERMS_VERSION,
    WARN_DAYS,
    email_for,
    error_code,
)

# --- IDs ---

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
PLAYER_ID = "11111111-1111-4111-8111-000000000003"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
INTERNAL_ORG_ID = "00000000-0000-4000-8000-000000000001"

# Throwaway accounts, created and removed by each test
GONE = "dddddddd-dddd-4ddd-8ddd-000000000001"
OTHER = "dddddddd-dddd-4ddd-8ddd-000000000002"
SECOND_ADMIN = "dddddddd-dddd-4ddd-8ddd-000000000003"
ORPHAN = "dddddddd-dddd-4ddd-8ddd-000000000004"

PERMISSION_DENIED = "42501"
LAST_ADMIN = "DU001"
LOCK_NOT_AVAILABLE = "55P03"


# Every app_private function each role may run. The grant tests
# compare these with the database itself, so a new definer function
# fails CI until its grants are reviewed and listed here.
API_FUNCTIONS = {
    "app_private.accept_terms(uuid,text,smallint)",
    "app_private.account_exists(uuid)",
    "app_private.delete_account(uuid)",
    "app_private.delete_org(uuid,uuid)",
    "app_private.idle_days(uuid)",
    "app_private.lock_admins()",
    "app_private.mfa_enrolled(uuid)",
    "app_private.reset_mfa(uuid,uuid)",
    "app_private.set_org_leaderboard(uuid,uuid,boolean)",
    "app_private.set_org_retention(uuid,uuid,integer)",
    "app_private.warn_days()",
}
JOB_FUNCTIONS = {
    "app_private.delete_inactive_account(uuid)",
    "app_private.idle_days(uuid)",
    "app_private.mark_warned(uuid,integer)",
    "app_private.purge_orphan_auth_users(integer)",
    "app_private.record_retention_run(jsonb)",
    "app_private.trim_audit_events()",
    "app_private.trim_auth_audit()",
    "app_private.trim_case_reports()",
    "app_private.warn_days()",
}
EXPECTED_EXECUTE = {
    "anon": set(),
    "authenticated": set(),
    "service_role": set(),
    "app_api": API_FUNCTIONS,
    "retention_job": JOB_FUNCTIONS,
    "supabase_auth_admin": {"app_private.before_user_created(jsonb)"},
}

# --- Helpers ---


# Autocommit connection as `url`, for calls whose effects other
# connections must see
def live(url: str):
    return psycopg.connect(url, row_factory=dict_row, autocommit=True)


# Copy of the public seed case written by `author_id`, back-dated so a
# trigger bump would show
def authored_case(committed, author_id: str) -> str:
    return committed.case(
        "insert into cases (organization_id, created_by, title, summary,"
        " difficulty, patient_name, patient_age, patient_sex,"
        " discipline_id, updated_at)"
        " select organization_id, %s, 'Deletion test', summary,"
        " difficulty, patient_name, patient_age, patient_sex,"
        " discipline_id, '2026-01-01' from cases where id = %s"
        " returning id",
        [author_id, PUBLIC_CASE_ID],
    )


# Audit-log row shaped like the ones Supabase Auth writes, from
# `days_ago` days back
def audit_row(conn, user_id: str, days_ago: int = 0):
    conn.execute(
        "insert into auth.audit_log_entries"
        " (id, payload, created_at, ip_address)"
        " values (gen_random_uuid(),"
        " json_build_object('action', 'login', 'actor_id', %s::text,"
        " 'actor_username', 'x@example.com'),"
        " now() - make_interval(days => %s), '10.0.0.1')",
        [user_id, days_ago],
    )


# How many rows a `select count(*) n ...` query counts
def count(conn, sql: str, params=None) -> int:
    return conn.execute(sql, params).fetchone()["n"]


# Auth and profile rows left for `user_id`
def account_rows(conn, user_id: str) -> dict:
    return {
        "auth": count(
            conn,
            "select count(*) n from auth.users where id = %s",
            [user_id],
        ),
        "profile": count(
            conn, "select count(*) n from users where id = %s", [user_id]
        ),
        "audit": count(
            conn,
            "select count(*) n from auth.audit_log_entries"
            " where payload ->> 'actor_id' = %s",
            [user_id],
        ),
    }


GONE_ROWS = {"auth": 0, "profile": 0, "audit": 0}

# --- Columns & trigger ---


# Existing profiles start active and unwarned
def test_activity_columns_exist_and_start_unwarned(admin):
    row = admin.execute(
        "select last_active_at, retention_warned_at from users where id = %s",
        [PLAYER_ID],
    ).fetchone()
    assert row["last_active_at"] is not None
    assert row["retention_warned_at"] is None


# The API may write the activity columns, not the terms date
def test_api_may_touch_activity_columns_only(api):
    api.execute(
        "update users set last_active_at = now(),"
        " retention_warned_at = null where id = %s",
        [PLAYER_ID],
    )
    sql = "update users set accepted_terms_at = now() where id = %s"
    assert error_code(api, sql, [PLAYER_ID]) == PERMISSION_DENIED


# Losing the author doesn't count as an edit
def test_case_updated_at_ignores_author_removal(committed):
    committed.account(GONE, role="author", org_id=INTERNAL_ORG_ID)
    case_id = authored_case(committed, GONE)
    conn = committed.conn
    stamp_sql = "select updated_at::date::text d from cases where id = %s"

    conn.execute("update cases set created_by = null where id = %s", [case_id])
    assert conn.execute(stamp_sql, [case_id]).fetchone()["d"] == ("2026-01-01")

    conn.execute("update cases set title = 'Edited' where id = %s", [case_id])
    assert conn.execute(stamp_sql, [case_id]).fetchone()["d"] != ("2026-01-01")


# --- delete_account (called by the API) ---


# Deleting removes the user's data and keeps others' records
def test_delete_account_removes_personal_data(committed):
    committed.account(GONE, role="author", org_id=INTERNAL_ORG_ID)
    committed.account(OTHER)
    conn = committed.conn
    case_id = authored_case(committed, GONE)
    conn.execute(
        "insert into player_sessions (user_id, case_id, moves_remaining,"
        " starting_points, points_remaining)"
        " values (%s, %s, 10, 1000, 1000)",
        [GONE, PUBLIC_CASE_ID],
    )
    # Their own history, and a change they made to someone else
    conn.execute(
        "insert into role_changes (user_id, changed_by, from_role,"
        " to_role, reason) values"
        " (%s, null, 'player', 'author', 'promote'),"
        " (%s, %s, 'player', 'author', 'promote')",
        [GONE, OTHER, GONE],
    )
    conn.execute(
        "insert into case_status_changes (case_id, from_status,"
        " to_status, changed_by, note, attested_no_phi)"
        " values (%s, 'draft', 'in_review', %s, 'Kept note', true)",
        [case_id, GONE],
    )
    audit_row(conn, GONE)
    audit_row(conn, OTHER)

    with live(API_URL) as api:
        api.execute("select app_private.delete_account(%s)", [GONE])

    assert account_rows(conn, GONE) == GONE_ROWS
    assert account_rows(conn, OTHER)["audit"] == 1
    assert not count(
        conn,
        "select count(*) n from player_sessions where user_id = %s",
        [GONE],
    )
    assert not count(
        conn,
        "select count(*) n from role_changes where user_id = %s",
        [GONE],
    )
    assert conn.execute(
        "select changed_by from role_changes where user_id = %s", [OTHER]
    ).fetchone() == {"changed_by": None}
    assert conn.execute(
        "select created_by, updated_at::date::text d from cases where id = %s",
        [case_id],
    ).fetchone() == {"created_by": None, "d": "2026-01-01"}
    assert conn.execute(
        "select changed_by, note from case_status_changes where case_id = %s",
        [case_id],
    ).fetchone() == {"changed_by": None, "note": "Kept note"}


# Audit rows about the deleted account lose its id; others keep theirs
def test_delete_account_clears_audit_target_id(committed):
    committed.account(GONE, role="author", org_id=INTERNAL_ORG_ID)
    committed.account(OTHER)
    conn = committed.conn
    sql = (
        "insert into audit_events (actor_id, action, target_type,"
        " target_id) values (%s, 'member.role_change', 'user', %s)"
        " returning id"
    )
    about_gone = conn.execute(sql, [ADMIN_ID, GONE]).fetchone()["id"]
    about_other = conn.execute(sql, [ADMIN_ID, OTHER]).fetchone()["id"]

    with live(API_URL) as api:
        api.execute("select app_private.delete_account(%s)", [GONE])

    read = (
        "select actor_id::text actor_id, target_id::text target_id"
        " from audit_events where id = %s"
    )
    assert conn.execute(read, [about_gone]).fetchone() == {
        "actor_id": ADMIN_ID,
        "target_id": None,
    }
    assert conn.execute(read, [about_other]).fetchone()["target_id"] == OTHER


# The database itself refuses to delete the last admin
def test_delete_account_refuses_last_internal_admin(api):
    sql = "select app_private.delete_account(%s)"
    assert error_code(api, sql, [ADMIN_ID]) == LAST_ADMIN


# An admin can go while another remains
def test_delete_account_allows_admin_when_another_exists(committed):
    committed.account(SECOND_ADMIN, role="admin", org_id=INTERNAL_ORG_ID)
    with live(API_URL) as api:
        api.execute("select app_private.delete_account(%s)", [SECOND_ADMIN])
    assert account_rows(committed.conn, SECOND_ADMIN) == GONE_ROWS


# Admin removals wait for each other
def test_admin_lock_serialises_admin_removal(committed):
    committed.account(SECOND_ADMIN, role="admin", org_id=INTERNAL_ORG_ID)
    with live(API_URL) as holder, live(API_URL) as other:
        holder.autocommit = False
        holder.execute("select app_private.lock_admins()")
        other.execute("set lock_timeout = '200ms'")
        code = error_code(
            other, "select app_private.delete_account(%s)", [SECOND_ADMIN]
        )
        holder.rollback()
    assert code == LOCK_NOT_AVAILABLE
    assert account_rows(committed.conn, SECOND_ADMIN)["profile"] == 1


# --- Grants ---


# Signatures of the app_private functions role may execute, read from
# the catalogue so functions no list knows about are seen too
def executable(admin, role: str) -> set[str]:
    rows = admin.execute(
        "select p.oid::regprocedure::text sig from pg_proc p"
        " join pg_namespace n on n.oid = p.pronamespace"
        " where n.nspname = 'app_private'"
        " and has_function_privilege(%s, p.oid, 'execute')",
        [role],
    ).fetchall()
    return {row["sig"] for row in rows}


# The browser's roles can't even reach the private schema
@pytest.mark.parametrize("role", ["anon", "authenticated", "service_role"])
def test_public_roles_cannot_reach_app_private(admin, role):
    usage = admin.execute(
        "select has_schema_privilege(%s, 'app_private', 'usage') ok",
        [role],
    ).fetchone()["ok"]
    assert usage is False


# Each role may execute exactly its listed functions: nothing new is
# callable by anyone until it is added above
@pytest.mark.parametrize("role", sorted(EXPECTED_EXECUTE))
def test_each_role_executes_exactly_its_functions(admin, role):
    assert executable(admin, role) == EXPECTED_EXECUTE[role]


# PUBLIC has no EXECUTE on any private function
def test_public_pseudo_role_has_no_execute(admin):
    rows = admin.execute(
        "select p.proname from pg_proc p"
        " join pg_namespace n on n.oid = p.pronamespace"
        " where n.nspname = 'app_private'"
        " and exists (select 1 from aclexplode(coalesce(p.proacl,"
        " acldefault('f', p.proowner))) a where a.grantee = 0)"
    ).fetchall()
    assert rows == []


# Internal helpers are callable by nobody directly
def test_internal_helpers_are_not_callable(api, job):
    for conn in (api, job):
        sql = "select app_private.remove_account(%s)"
        assert error_code(conn, sql, [PLAYER_ID]) == PERMISSION_DENIED


# --- retention_job role ---


# The job can read what it needs about users
def test_job_reads_retention_columns_of_users(job):
    row = job.execute(
        "select id, email, display_name, role, last_active_at,"
        " retention_warned_at from users where id = %s",
        [PLAYER_ID],
    ).fetchone()
    assert row["email"] == "player@example.com"


# The job records warnings only through mark_warned, never directly
def test_job_cannot_update_users_directly(job):
    denied = [
        "update users set retention_warned_at = now() where id = %s",
        "update users set last_active_at = now() where id = %s",
        "update users set role = 'admin' where id = %s",
    ]
    for sql in denied:
        assert error_code(job, sql, [PLAYER_ID]) == PERMISSION_DENIED


# The job can't read or change anything else
@pytest.mark.parametrize(
    "sql",
    [
        "select count(*) from cases",
        "select count(*) from player_sessions",
        "select count(*) from auth.users",
        "select accepted_terms_at from users",
        "delete from users",
    ],
)
def test_job_is_denied_everything_else(job, sql):
    assert error_code(job, sql) == PERMISSION_DENIED


# --- delete_inactive_account (called by the retention job) ---


# Account inactive for `idle` days, warned `warned` days ago (or never)
def idle_account(committed, user_id, idle, warned=None, role="player"):
    org = INTERNAL_ORG_ID if role != "player" else None
    committed.account(user_id, role=role, org_id=org)
    committed.conn.execute(
        "update users set last_active_at = now() - make_interval("
        "days => %s), retention_warned_at = case when %s::int is null"
        " then null else now() - make_interval(days => %s) end"
        " where id = %s",
        [idle, warned, warned or 0, user_id],
    )


# Call the job's delete function as the job; returns its result
def job_delete(user_id: str) -> bool:
    with live(JOB_URL) as job:
        return job.execute(
            "select app_private.delete_inactive_account(%s) ok", [user_id]
        ).fetchone()["ok"]


# The database re-checks inactivity and notice before deleting
@pytest.mark.parametrize(
    ("idle", "warned", "deleted"),
    [
        (IDLE_DAYS + 1, WARN_DAYS + 1, True),
        (IDLE_DAYS + 1, WARN_DAYS - 1, False),  # warned too recently
        (IDLE_DAYS + 1, None, False),  # never warned
        (IDLE_DAYS - 1, WARN_DAYS + 1, False),  # came back since
    ],
)
def test_delete_inactive_rechecks_the_rule(committed, idle, warned, deleted):
    idle_account(committed, GONE, idle, warned)
    assert job_delete(GONE) is deleted
    expected = 0 if deleted else 1
    assert account_rows(committed.conn, GONE)["auth"] == expected


# The job never deletes the last internal admin
def test_delete_inactive_skips_last_internal_admin(committed):
    committed.conn.execute(
        "update users set last_active_at = now() - interval '800 days',"
        " retention_warned_at = now() - interval '40 days'"
        " where id = %s",
        [ADMIN_ID],
    )
    try:
        assert job_delete(ADMIN_ID) is False
    finally:
        committed.conn.execute(
            "update users set last_active_at = now(),"
            " retention_warned_at = null where id = %s",
            [ADMIN_ID],
        )


# A user coming back mid-run is not deleted
def test_delete_inactive_waits_for_a_concurrent_touch(committed):
    idle_account(committed, GONE, IDLE_DAYS + 1, WARN_DAYS + 1)
    result = {}
    with live(API_URL) as api:
        api.autocommit = False
        # The API's activity update holds the row until it commits
        api.execute(
            "update users set last_active_at = now(),"
            " retention_warned_at = null where id = %s",
            [GONE],
        )
        worker = threading.Thread(
            target=lambda: result.update(ok=job_delete(GONE))
        )
        worker.start()
        worker.join(0.3)
        assert worker.is_alive()  # blocked on the row lock
        api.commit()
        worker.join(5)
    assert result == {"ok": False}
    assert account_rows(committed.conn, GONE)["auth"] == 1


# --- purge_orphan_auth_users / trim_auth_audit ---


# Only old sign-ups without a profile are purged
def test_purge_removes_only_old_accounts_without_profile(committed):
    committed.account(ORPHAN, profile=False, created_at="2020-01-01")
    committed.account(OTHER, profile=False)  # signed up just now
    committed.account(GONE, created_at="2020-01-01")  # has a profile
    audit_row(committed.conn, ORPHAN)
    with live(JOB_URL) as job:
        purged = job.execute(
            "select app_private.purge_orphan_auth_users(500) n"
        ).fetchone()["n"]
    assert purged >= 1
    conn = committed.conn
    assert account_rows(conn, ORPHAN) == GONE_ROWS
    assert account_rows(conn, OTHER)["auth"] == 1
    assert account_rows(conn, GONE)["auth"] == 1


# A sign-up still in progress (its profile insert locks the auth row)
# is skipped, not waited on or deleted; once the profile commits the
# account survives, with its audit rows
def test_purge_spares_an_account_being_signed_up(committed):
    committed.account(ORPHAN, profile=False, created_at="2020-01-01")
    audit_row(committed.conn, ORPHAN)
    with psycopg.connect(ADMIN_URL, row_factory=dict_row) as signup:
        signup.execute(
            "insert into users (id, role, accepted_terms_at, email,"
            " terms_version, age_confirmed_at, confirmed_min_age)"
            " values (%s, 'player', now(), %s, %s, now(), 18)",
            [ORPHAN, email_for(ORPHAN), TERMS_VERSION],
        )
        # A lock timeout makes a missing SKIP LOCKED fail, not hang
        with psycopg.connect(
            JOB_URL,
            row_factory=dict_row,
            autocommit=True,
            options="-c lock_timeout=2s",
        ) as job:
            job.execute("select app_private.purge_orphan_auth_users(500)")
        assert account_rows(committed.conn, ORPHAN)["auth"] == 1
        signup.commit()
    with live(JOB_URL) as job:
        job.execute("select app_private.purge_orphan_auth_users(500)")
    assert account_rows(committed.conn, ORPHAN) == {
        "auth": 1,
        "profile": 1,
        "audit": 1,
    }


# The purge stops at its cap
def test_purge_respects_its_cap(committed):
    committed.account(ORPHAN, profile=False, created_at="2020-01-01")
    committed.account(OTHER, profile=False, created_at="2020-01-02")
    with live(JOB_URL) as job:
        purged = job.execute(
            "select app_private.purge_orphan_auth_users(1) n"
        ).fetchone()["n"]
    assert purged == 1
    left = (
        account_rows(committed.conn, ORPHAN)["auth"]
        + account_rows(committed.conn, OTHER)["auth"]
    )
    assert left == 1


# Audit rows older than 90 days go; newer ones stay
def test_trim_audit_keeps_the_last_90_days(committed):
    committed.account(GONE)
    audit_row(committed.conn, GONE, days_ago=AUTH_AUDIT_DAYS + 1)
    audit_row(committed.conn, GONE, days_ago=AUTH_AUDIT_DAYS - 1)
    with live(JOB_URL) as job:
        job.execute("select app_private.trim_auth_audit()")
    assert account_rows(committed.conn, GONE)["audit"] == 1
