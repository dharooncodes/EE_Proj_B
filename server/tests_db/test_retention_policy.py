# Author:      Wajid Ali Saleem Chaudhry
# Description: Database, job and API tests for configurable retention
#              (compliance H7): the policy row, a university's own idle
#              period, tenant isolation, cancelled warnings, grants,
#              the audit row and PUT /admin/orgs/{id}/retention.

import threading
import uuid

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db import retention as job_db
from app.db.pool import create_pool
from app.jobs.retention import run
from app.main import create_app
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import (
    ADMIN_URL,
    API_URL,
    IDLE_DAYS,
    JOB_URL,
    WARN_DAYS,
    email_for,
    enrol,
    error_code,
    make_account,
)

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
INTERNAL_ORG = "00000000-0000-4000-8000-000000000001"
MISSING = "00000000-0000-4000-8000-0000000000ff"
SITE = "https://diagnosis.example"

# This file's accounts
MINE = "abababab-abab-4bab-8bab-000000000001"  # university A player
THEIRS = "abababab-abab-4bab-8bab-000000000002"  # university B player
PUBLIC = "abababab-abab-4bab-8bab-000000000003"  # no university
BOSS = "abababab-abab-4bab-8bab-000000000004"  # university A admin

CHECK_VIOLATION = "23514"
PERMISSION_DENIED = "42501"
PROTECTED_ORG = "DU002"
MISSING_ORG = "DU003"
NOT_ADMIN = "DU004"

SET = "select app_private.set_org_retention(%s, %s, %s::integer)"

# --- Helpers ---


# A throwaway university; returns its id
def new_university(conn) -> str:
    return conn.execute(
        "insert into organizations (name, type) values (%s, 'university')"
        " returning id::text as id",
        [f"Retention University {uuid.uuid4().hex[:8]}"],
    ).fetchone()["id"]


# Give a university its own period, as the internal admin
def override(conn, org_id: str, days: int | None) -> None:
    conn.execute(SET, [org_id, ADMIN_ID, days])


# Back-date an account: idle `idle` days, warned `warned` days ago
def age(conn, user_id: str, idle: int, warned: int | None = None) -> None:
    conn.execute(
        "update users set last_active_at = now() - make_interval("
        "days => %s), retention_warned_at = case when %s::int is null"
        " then null else now() - make_interval(days => %s) end"
        " where id = %s",
        [idle, warned, warned or 0, user_id],
    )


# Has the account a pending warning?
def warned(conn, user_id: str) -> bool:
    return conn.execute(
        "select retention_warned_at is not null as w from users where id = %s",
        [user_id],
    ).fetchone()["w"]


# Does the account still exist?
def exists(conn, user_id: str) -> bool:
    return (
        conn.execute("select 1 from users where id = %s", [user_id]).fetchone()
        is not None
    )


# The period that applies to an org (None = no org)
def idle_days(conn, org_id: str | None) -> int:
    return conn.execute(
        "select app_private.idle_days(%s) as d", [org_id]
    ).fetchone()["d"]


# The job's own delete call, here as the transaction's role
def delete_inactive(conn, user_id: str) -> bool:
    return conn.execute(
        "select app_private.delete_inactive_account(%s) as ok", [user_id]
    ).fetchone()["ok"]


# Universities A and B with a player each, and one public player; all
# rolled back with the test
@pytest.fixture
def two_orgs(admin):
    a, b = new_university(admin), new_university(admin)
    make_account(admin, MINE, org_id=a)
    make_account(admin, THEIRS, org_id=b)
    make_account(admin, PUBLIC)
    return a, b


# --- Which period applies ---


# No override: the platform default, with or without a university
def test_default_period_applies_without_an_override(admin, two_orgs):
    a, _b = two_orgs
    assert idle_days(admin, a) == IDLE_DAYS
    assert idle_days(admin, None) == IDLE_DAYS
    row = admin.execute("select app_private.warn_days() as d").fetchone()
    assert row["d"] == WARN_DAYS


# One university's period changes nothing for anyone else
def test_override_applies_to_that_university_only(admin, two_orgs):
    a, b = two_orgs
    override(admin, a, 365)
    assert idle_days(admin, a) == 365
    assert idle_days(admin, b) == IDLE_DAYS
    assert idle_days(admin, None) == IDLE_DAYS
    override(admin, a, None)
    assert idle_days(admin, a) == IDLE_DAYS


# Outside one to six years the database refuses
@pytest.mark.parametrize("days", [364, 2191, 0, -1])
def test_override_outside_the_bounds_is_refused(admin, two_orgs, days):
    a, _b = two_orgs
    assert error_code(admin, SET, [a, ADMIN_ID, days]) == CHECK_VIOLATION


# The floor and ceiling themselves are allowed
@pytest.mark.parametrize("days", [365, 2190])
def test_override_at_the_bounds_is_allowed(admin, two_orgs, days):
    a, _b = two_orgs
    override(admin, a, days)
    assert idle_days(admin, a) == days


# The internal org always uses the default, even by direct update
def test_internal_org_cannot_have_an_override(admin):
    assert error_code(admin, SET, [INTERNAL_ORG, ADMIN_ID, 365]) == (
        PROTECTED_ORG
    )
    sql = "update organizations set retention_idle_days = 365 where id = %s"
    assert error_code(admin, sql, [INTERNAL_ORG]) == CHECK_VIOLATION


# The function checks the org exists and the caller is an admin
def test_set_retention_refuses_unknown_org_and_non_admins(admin, two_orgs):
    a, _b = two_orgs
    assert error_code(admin, SET, [MISSING, ADMIN_ID, 365]) == MISSING_ORG
    make_account(admin, BOSS, role="org_admin", org_id=a)
    enrol(admin, BOSS)
    assert error_code(admin, SET, [a, BOSS, 365]) == NOT_ADMIN


# --- Deletion under each period ---


# 400 days idle: due under a one-year override, not under the default
def test_delete_honours_each_accounts_period(admin, two_orgs):
    a, _b = two_orgs
    override(admin, a, 365)
    for user_id in (MINE, THEIRS, PUBLIC):
        age(admin, user_id, 400, warned=WARN_DAYS + 1)
    assert delete_inactive(admin, THEIRS) is False
    assert delete_inactive(admin, PUBLIC) is False
    assert delete_inactive(admin, MINE) is True
    assert [exists(admin, u) for u in (MINE, THEIRS, PUBLIC)] == [
        False,
        True,
        True,
    ]


# A longer override keeps accounts the default would delete
def test_longer_override_keeps_an_account(admin, two_orgs):
    a, _b = two_orgs
    override(admin, a, 1095)
    age(admin, MINE, IDLE_DAYS + 5, warned=WARN_DAYS + 1)
    assert delete_inactive(admin, MINE) is False


# --- Cancelled warnings (decision 35) ---


# A change cancels warnings in that university and nowhere else
def test_change_clears_only_that_universitys_warnings(admin, two_orgs):
    a, _b = two_orgs
    for user_id in (MINE, THEIRS, PUBLIC):
        age(admin, user_id, 710, warned=5)
    override(admin, a, 1095)
    assert [warned(admin, u) for u in (MINE, THEIRS, PUBLIC)] == [
        False,
        True,
        True,
    ]


# Pinning the default as the university's own period changes nothing
# in force: warnings stay, but the change is still audited
def test_same_period_in_force_keeps_warnings(admin, two_orgs):
    a, _b = two_orgs
    age(admin, MINE, 710, warned=5)
    override(admin, a, IDLE_DAYS)
    assert warned(admin, MINE) is True
    n = admin.execute(
        "select count(*) as n from audit_events where target_id = %s",
        [a],
    ).fetchone()["n"]
    assert n == 1


# The API can't set a period behind the audit row's back, but can
# still rotate a join code
def test_api_cannot_update_the_period_directly(api):
    sql = "update organizations set retention_idle_days = 365"
    assert error_code(api, sql) == PERMISSION_DENIED
    api.execute("update organizations set join_code_rotated_at = now()")


# Saving the same value keeps warnings and writes no audit row
def test_unchanged_period_does_nothing(admin, two_orgs):
    a, _b = two_orgs
    override(admin, a, 1095)
    age(admin, MINE, 1080, warned=5)
    override(admin, a, 1095)
    assert warned(admin, MINE) is True
    n = admin.execute(
        "select count(*) as n from audit_events where target_id = %s",
        [a],
    ).fetchone()["n"]
    assert n == 1


# Moving to another university, or leaving, cancels the warning
@pytest.mark.parametrize("move_to_b", [True, False])
def test_changing_university_clears_the_warning(admin, two_orgs, move_to_b):
    _a, b = two_orgs
    age(admin, MINE, 710, warned=5)
    admin.execute(
        "update users set organization_id = %s where id = %s",
        [b if move_to_b else None, MINE],
    )
    assert warned(admin, MINE) is False


# Updating other columns leaves the warning alone
def test_other_updates_keep_the_warning(admin, two_orgs):
    a, _b = two_orgs
    age(admin, MINE, 710, warned=5)
    admin.execute(
        "update users set display_name = 'x', organization_id = %s"
        " where id = %s",
        [a, MINE],
    )
    assert warned(admin, MINE) is True


# --- Audit row ---


# Who, which university, and the two periods: nothing about members
def test_change_writes_an_audit_row(admin, two_orgs):
    a, _b = two_orgs
    override(admin, a, 365)
    override(admin, a, None)
    rows = admin.execute(
        "select actor_id::text, action, target_type,"
        " organization_id::text, summary from audit_events"
        " where target_id = %s order by summary ->> 'from' nulls first",
        [a],
    ).fetchall()
    assert [row["summary"] for row in rows] == [
        {"from": None, "to": 365},
        {"from": 365, "to": None},
    ]
    assert rows[0] == {
        "actor_id": ADMIN_ID,
        "action": "org.retention_change",
        "target_type": "organization",
        "organization_id": a,
        "summary": {"from": None, "to": 365},
    }


# --- Trims read the policy row ---

# function name -> (policy column, insert of one row `days` days old)
TRIMS = {
    "trim_audit_events": (
        "audit_events_days",
        "insert into audit_events (action, target_type, occurred_at)"
        " values ('case.save', 'case', now() - make_interval(days => %s))"
        " returning id::text as id",
        "audit_events",
    ),
    "trim_auth_audit": (
        "auth_audit_days",
        "insert into auth.audit_log_entries (id, payload, created_at,"
        " ip_address) values (gen_random_uuid(), '{}',"
        " now() - make_interval(days => %s), '10.0.0.1')"
        " returning id::text as id",
        "auth.audit_log_entries",
    ),
}


# Each trim removes what is older than the policy says, and no more
@pytest.mark.parametrize("name", list(TRIMS))
def test_trim_follows_the_policy_row(admin, name):
    column, insert, table = TRIMS[name]
    admin.execute(f"update retention_policy set {column} = 100")
    old = admin.execute(insert, [101]).fetchone()["id"]
    recent = admin.execute(insert, [99]).fetchone()["id"]
    admin.execute(f"select app_private.{name}()")
    kept = admin.execute(
        f"select id::text as id from {table} where id::text = any(%s)",
        [[old, recent]],
    ).fetchall()
    assert [row["id"] for row in kept] == [recent]


# Resolved reports follow the policy row too
def test_report_trim_follows_the_policy_row(admin):
    admin.execute("update retention_policy set resolved_reports_days = 100")
    case_id = admin.execute("select id from cases limit 1").fetchone()["id"]
    ids = [
        admin.execute(
            "insert into case_reports (case_id, case_version, category,"
            " details, status, resolved_at) values (%s, 1, 'other', 'x',"
            " 'resolved', now() - make_interval(days => %s))"
            " returning id::text as id",
            [case_id, days],
        ).fetchone()["id"]
        for days in (101, 99)
    ]
    admin.execute("select app_private.trim_case_reports()")
    kept = admin.execute(
        "select id::text as id from case_reports where id::text = any(%s)",
        [ids],
    ).fetchall()
    assert [row["id"] for row in kept] == [ids[1]]


# The orphan purge uses the policy row's age
def test_orphan_purge_follows_the_policy_row(admin):
    admin.execute("update retention_policy set orphan_days = 10")
    make_account(admin, MINE, profile=False, created_at="2020-01-01")
    make_account(admin, THEIRS, profile=False, created_at="now")
    admin.execute("select app_private.purge_orphan_auth_users(500)")
    left = admin.execute(
        "select id::text as id from auth.users where id = any(%s)",
        [[MINE, THEIRS]],
    ).fetchall()
    assert [row["id"] for row in left] == [THEIRS]


# --- Grants ---


# Nobody reads or changes the policy row directly
@pytest.mark.parametrize(
    "sql",
    [
        "select * from retention_policy",
        "update retention_policy set idle_days = 400",
    ],
)
def test_app_roles_cannot_touch_the_policy(api, job, sql):
    for conn in (api, job):
        assert error_code(conn, sql) == PERMISSION_DENIED


# Only the API may change a period; both may read the one in force
def test_only_the_api_may_change_a_period(api, job):
    assert error_code(job, SET, [MISSING, ADMIN_ID, 365]) == PERMISSION_DENIED
    assert error_code(api, SET, [MISSING, ADMIN_ID, 365]) == MISSING_ORG
    for conn in (api, job):
        assert idle_days(conn, None) == IDLE_DAYS


# The browser's roles get nothing new
@pytest.mark.parametrize("role", ["anon", "authenticated", "service_role"])
def test_public_roles_cannot_call_the_new_functions(admin, role):
    for signature in (
        "app_private.idle_days(uuid)",
        "app_private.warn_days()",
        "app_private.set_org_retention(uuid,uuid,integer)",
    ):
        row = admin.execute(
            "select has_function_privilege(%s, %s, 'execute') as ok",
            [role, signature],
        ).fetchone()
        assert row["ok"] is False, signature


# --- The job ---


# Records what would have been emailed
class FakeMailer:
    # Start with nothing sent
    def __init__(self):
        self.sent: list[tuple[str, str, str]] = []

    # Record the email
    def send(self, to: str, subject: str, body: str) -> None:
        self.sent.append((to, subject, body))


# Autocommit connection as the job's own login
@pytest.fixture
def job_conn():
    with psycopg.connect(
        JOB_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Committed university with a one-year period and a player in each of
# it and the platform at large; removed afterwards
@pytest.fixture
def live_org(committed):
    org = new_university(committed.conn)
    try:
        override(committed.conn, org, 365)
        committed.account(MINE, org_id=org)
        committed.account(PUBLIC)
        yield org
    finally:
        committed.clean()
        committed.conn.execute("delete from organizations where id = %s", [org])


# At 340 days only the one-year university's member is due a warning,
# and the email names their period
def test_job_warns_by_each_accounts_period(committed, job_conn, live_org):
    for user_id in (MINE, PUBLIC):
        age(committed.conn, user_id, 340)
    mailer = FakeMailer()
    report = run(job_conn, mailer, SITE)
    assert report.warned == 1
    ((to, _subject, body),) = mailer.sent
    assert to == email_for(MINE)
    assert "haven't been used for\n1 year." in body
    assert warned(committed.conn, PUBLIC) is False


# The job deletes by each account's period
def test_job_deletes_by_each_accounts_period(committed, job_conn, live_org):
    for user_id in (MINE, PUBLIC):
        age(committed.conn, user_id, 400, warned=WARN_DAYS + 1)
    report = run(job_conn, FakeMailer(), SITE)
    assert report.deleted == 1
    assert exists(committed.conn, MINE) is False
    assert exists(committed.conn, PUBLIC) is True


# A period changed while the email was sending leaves the account
# unmarked, so a fresh warning goes out with the right date
def test_warning_is_not_marked_if_the_period_changed(
    committed, job_conn, live_org
):
    age(committed.conn, MINE, 340)
    assert job_db.mark_warned(job_conn, MINE, IDLE_DAYS) is False
    assert warned(committed.conn, MINE) is False
    assert job_db.mark_warned(job_conn, MINE, 365) is True


# A mark that overlaps an uncommitted change waits for it, then sees
# the new period and refuses
def test_mark_waits_for_an_uncommitted_change(committed, live_org):
    age(committed.conn, MINE, 340)
    result = {}

    # Mark as the job, on its own connection
    def mark():
        with psycopg.connect(
            JOB_URL, autocommit=True, row_factory=dict_row
        ) as conn:
            result.update(ok=job_db.mark_warned(conn, MINE, 365))

    with psycopg.connect(API_URL, row_factory=dict_row) as api:
        api.execute(SET, [live_org, ADMIN_ID, 2190])
        worker = threading.Thread(target=mark)
        worker.start()
        worker.join(0.3)
        assert worker.is_alive()  # blocked on the org row lock
        api.commit()
        worker.join(5)
    assert result == {"ok": False}
    assert warned(committed.conn, MINE) is False


# --- API ---


# The app under test on the least-privilege pool
@pytest.fixture(scope="module")
def api_app():
    pool = create_pool(API_URL)
    issuer = SteppedUpIssuer()
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client, issuer
    pool.close()


# A committed university with an org admin and a player
@pytest.fixture
def api_org(committed):
    org = new_university(committed.conn)
    try:
        committed.account(BOSS, role="org_admin", org_id=org)
        enrol(committed.conn, BOSS)
        committed.account(MINE, org_id=org)
        yield org
    finally:
        committed.clean()
        committed.conn.execute("delete from organizations where id = %s", [org])


# Auth headers for one of the accounts used here
def auth(issuer, user_id, email=None):
    return issuer.auth(user_id, claims={"email": email or email_for(user_id)})


# Internal admin auth
def admin_auth(issuer):
    return auth(issuer, ADMIN_ID, "admin@example.com")


# Set, read back, show to the university, and reset
def test_api_sets_and_resets_a_period(api_app, api_org):
    client, issuer = api_app
    url = f"/admin/orgs/{api_org}/retention"
    res = client.put(url, json={"idleDays": 1095}, headers=admin_auth(issuer))
    assert res.status_code == 200
    assert res.json()["retentionIdleDays"] == 1095
    assert res.json()["effectiveIdleDays"] == 1095

    orgs = client.get("/admin/orgs", headers=admin_auth(issuer)).json()
    (listed,) = [o for o in orgs if o["id"] == api_org]
    assert listed["effectiveIdleDays"] == 1095
    own = client.get("/org", headers=auth(issuer, BOSS)).json()
    assert own["effectiveIdleDays"] == 1095

    res = client.put(url, json={"idleDays": None}, headers=admin_auth(issuer))
    assert res.json()["retentionIdleDays"] is None
    assert res.json()["effectiveIdleDays"] == IDLE_DAYS


# The university's own admin and its members can't change it
@pytest.mark.parametrize("who", [BOSS, MINE])
def test_api_is_internal_admins_only(api_app, api_org, who):
    client, issuer = api_app
    res = client.put(
        f"/admin/orgs/{api_org}/retention",
        json={"idleDays": 365},
        headers=auth(issuer, who),
    )
    assert res.status_code == 403
    with psycopg.connect(ADMIN_URL, row_factory=dict_row) as conn:
        assert idle_days(conn, api_org) == IDLE_DAYS


# Out of bounds, missing or mistyped values are refused
@pytest.mark.parametrize(
    "body",
    [{"idleDays": 364}, {"idleDays": 2191}, {"idleDays": "soon"}, {}],
)
def test_api_validates_the_period(api_app, api_org, body):
    client, issuer = api_app
    res = client.put(
        f"/admin/orgs/{api_org}/retention",
        json=body,
        headers=admin_auth(issuer),
    )
    assert res.status_code in (400, 422)
    assert res.json()["error"]["code"] == "INVALID_INPUT"


# The internal org is protected; an unknown one is a 404
@pytest.mark.parametrize(
    ("org_id", "status", "code"),
    [
        (INTERNAL_ORG, 409, "PROTECTED_ORG"),
        (MISSING, 404, "NOT_FOUND"),
        ("not-an-id", 404, "NOT_FOUND"),
    ],
)
def test_api_refuses_other_orgs(api_app, org_id, status, code):
    client, issuer = api_app
    res = client.put(
        f"/admin/orgs/{org_id}/retention",
        json={"idleDays": 365},
        headers=admin_auth(issuer),
    )
    assert (res.status_code, res.json()["error"]["code"]) == (status, code)
