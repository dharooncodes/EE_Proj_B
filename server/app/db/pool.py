# Author:      Wajid Ali Saleem Chaudhry
# Description: Postgres connection pool and a transaction helper.
#              Every query in app/db uses %s parameters (S14).

from collections.abc import Iterator
from contextlib import contextmanager

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool


# Pool connecting as the least-privilege api_server role (S18); rows
# come back as dicts keyed by column name. Each connection is checked
# when handed out, so one dropped while idle (DB restart, network) is
# replaced instead of failing the request with a 500.
def create_pool(database_url: str) -> ConnectionPool:
    return ConnectionPool(
        database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row},
        check=ConnectionPool.check_connection,
        open=True,
    )


# One transaction: commit if the block succeeds, roll back if it
# raises. Row locks taken inside are held until it ends.
@contextmanager
def transaction(pool: ConnectionPool) -> Iterator[Connection]:
    with pool.connection() as conn, conn.transaction():
        yield conn
