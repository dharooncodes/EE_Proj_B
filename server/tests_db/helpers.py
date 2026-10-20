# Author:      Wajid Ali Saleem Chaudhry
# Description: Helpers shared by the database test files.

import os

import psycopg

# Local-only defaults from `npx supabase start` and supabase/seed.sql
LOCAL_DB = "127.0.0.1:54322/postgres"
ADMIN_URL = os.environ.get(
    "TEST_ADMIN_DATABASE_URL",
    f"postgresql://postgres:postgres@{LOCAL_DB}",  # gitleaks:allow
)
API_URL = os.environ.get(
    "TEST_API_DATABASE_URL",
    f"postgresql://api_server:api-local-dev@{LOCAL_DB}",  # gitleaks:allow
)


# SQLSTATE a statement fails with. Runs in a savepoint, so the test's
# transaction stays usable afterwards.
def error_code(conn, sql: str, params=None) -> str:
    try:
        with conn.transaction():
            conn.execute(sql, params)
    except psycopg.Error as error:
        return error.sqlstate
    raise AssertionError(f"Expected statement to fail: {sql}")
