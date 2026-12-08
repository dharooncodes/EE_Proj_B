# Author:      Wajid Ali Saleem Chaudhry
# Description: Shared fixtures for tests against the local Supabase
#              stack (`npx supabase start`) — connections as postgres
#              and as the API's own api_server role.

from contextlib import contextmanager

import psycopg
import pytest
from psycopg.rows import dict_row

from tests_db.helpers import (
    ADMIN_URL,
    API_URL,
    JOB_URL,
    enrol,
    make_account,
)

SEED_ADMIN_ID = "11111111-1111-4111-8111-000000000001"
SEED_ORG_ADMIN_ID = "11111111-1111-4111-8111-000000000005"


# Connection whose whole test runs in one transaction, always rolled
# back — nothing a test writes survives it
@contextmanager
def _rolled_back(url: str):
    with (
        psycopg.connect(url, row_factory=dict_row) as conn,
        conn.transaction(force_rollback=True),
    ):
        yield conn


# Superuser connection, rolled back after each test
@pytest.fixture
def admin():
    with _rolled_back(ADMIN_URL) as conn:
        yield conn


# The API's least-privilege connection, rolled back after each test
@pytest.fixture
def api():
    with _rolled_back(API_URL) as conn:
        yield conn


# The retention job's least-privilege connection, rolled back after
# each test
@pytest.fixture
def job():
    with _rolled_back(JOB_URL) as conn:
        yield conn


# Rows a test commits so other connections can see them, removed again
# when the test ends
class Committed:
    # Wrap an autocommit superuser connection
    def __init__(self, conn):
        self.conn = conn
        self.user_ids: list[str] = []
        self.case_ids: list[str] = []

    # Create an account through it and remember to remove it
    def account(self, user_id: str, **fields) -> str:
        self.user_ids.append(user_id)
        return make_account(self.conn, user_id, **fields)

    # Run a statement and remember the case it returns (if any)
    def case(self, sql: str, params=None) -> str:
        case_id = self.conn.execute(sql, params).fetchone()["id"]
        self.case_ids.append(case_id)
        return case_id

    # Delete everything this test created; cascades remove the rest
    def clean(self):
        ids = self.user_ids
        self.conn.execute(
            "delete from cases where id = any(%s)", [self.case_ids]
        )
        self.conn.execute(
            "delete from auth.audit_log_entries"
            " where payload ->> 'actor_id' = any(%s::text[])",
            [ids],
        )
        self.conn.execute("delete from auth.users where id = any(%s)", [ids])


# Superuser autocommit connection for setup other connections must see
@pytest.fixture
def committed():
    with psycopg.connect(
        ADMIN_URL, row_factory=dict_row, autocommit=True
    ) as conn:
        rows = Committed(conn)
        try:
            yield rows
        finally:
            rows.clean()


# The seed admin and org admin need an authenticator for the API to
# serve them. A fresh database has none, so add them for the run; a
# developer's own are left alone.
@pytest.fixture(scope="session", autouse=True)
def enrolled_seed_staff():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        added = []
        try:
            for user_id in (SEED_ADMIN_ID, SEED_ORG_ADMIN_ID):
                enrolled = conn.execute(
                    "select app_private.mfa_enrolled(%s)", [user_id]
                ).fetchone()[0]
                if not enrolled:
                    added.append(enrol(conn, user_id))
            yield
        finally:
            conn.execute(
                "delete from auth.mfa_factors where id = any(%s::uuid[])",
                [added],
            )


# Audit rows any test writes through the API are removed after the
# run, so repeated local runs don't pile them up (H3)
@pytest.fixture(scope="session", autouse=True)
def drop_test_audit_rows():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        start = conn.execute("select clock_timestamp()").fetchone()[0]
        yield
        conn.execute(
            "delete from audit_events where occurred_at >= %s", [start]
        )
