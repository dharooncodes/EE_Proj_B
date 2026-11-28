# Author:      Wajid Ali Saleem Chaudhry
# Description: The admin audit log view (compliance H3): pages of
#              audit_events for internal admins.

from uuid import UUID

from psycopg_pool import ConnectionPool

from app.db import audit as db

AUDIT_PAGE_SIZE = 50


# One page of audit rows, newest first, with the paging details
def events(
    pool: ConnectionPool, group: str | None, org_id: UUID | None, page: int
) -> dict:
    with pool.connection() as conn:
        rows, total = db.list_events(
            conn, group, org_id, AUDIT_PAGE_SIZE, (page - 1) * AUDIT_PAGE_SIZE
        )
    return {
        "events": rows,
        "total": total,
        "page": page,
        "page_size": AUDIT_PAGE_SIZE,
    }
