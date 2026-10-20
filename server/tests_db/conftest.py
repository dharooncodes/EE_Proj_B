# Author:      Wajid Ali Saleem Chaudhry
# Description: Shared fixtures for tests against the local Supabase
#              stack (`npx supabase start`) — connections as postgres
#              and as the API's own api_server role.

from contextlib import contextmanager

import psycopg
import pytest
from psycopg.rows import dict_row

from tests_db.helpers import ADMIN_URL, API_URL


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
