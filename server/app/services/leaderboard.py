# Author:      Wajid Ali Saleem Chaudhry
# Description: Leaderboard flows (compliance M1): reading a board,
#              rerolling a nickname, listing or hiding yourself and a
#              university switching its board on or off.

from uuid import UUID

from psycopg import Connection
from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import leaderboard as db
from app.db.pool import transaction
from app.db.tenants import (
    MISSING_ORG_STATE,
    NOT_ADMIN_STATE,
    PROTECTED_ORG_STATE,
)
from app.domain.errors import DomainError
from app.domain.leaderboard import (
    TOP_ROWS,
    Period,
    board_for,
    check_board_open,
    check_can_be_listed,
    check_has_nickname,
    check_same_audience,
    period_start,
)
from app.domain.models import Actor, Org
from app.domain.nicknames import generate
from app.services import members
from app.services.clock import utc_now

# Fresh nicknames tried before giving up; there are millions, so even
# one clash is unlikely
NICKNAME_ATTEMPTS = 5
NICKNAME_INDEX = "users_leaderboard_nickname_key"

# --- Helpers ---


# The caller's nickname, listing and board. board_org_id names the
# board's audience and comes from the same read as everything else.
def _settings(conn: Connection, user: Actor, lock: bool = False) -> dict:
    row = db.find_settings(conn, user.id, lock)
    org = row["org_id"] and Org(row["org_id"], row["org_type"])
    board = board_for(user, org)
    return {
        "role": row["role"],
        "nickname": row["nickname"],
        "listed": row["opt_in_at"] is not None,
        "board": board,
        "board_org_id": row["org_id"] if board == "org" else None,
        "enabled": board == "public" or row["org_enabled"],
    }


# --- Boards ---


# The caller's own board for a period; LEADERBOARD_OFF if their
# university hasn't turned it on
def read_board(pool: ConnectionPool, user: Actor, period: Period) -> dict:
    with transaction(pool) as conn:
        # One snapshot: the switch that was checked and the tenant that
        # is queried can't change in between
        conn.execute(
            "set transaction isolation level repeatable read, read only"
        )
        mine = _settings(conn, user)
        check_board_open(mine["board"], mine["enabled"])
        rows = db.board_rows(
            conn,
            # From the caller's own row, never the request
            mine["board_org_id"],
            period_start(period, utc_now()),
            user.id,
            TOP_ROWS,
        )
    return {"board": mine["board"], "period": period, "rows": rows}


# --- The caller's own settings ---


# Nickname, whether listed, which board and whether it is open
def my_settings(pool: ConnectionPool, user: Actor) -> dict:
    with pool.connection() as conn:
        return _settings(conn, user)


# Give a player a new generated nickname, retrying if it is taken
def new_nickname(pool: ConnectionPool, user: Actor) -> dict:
    check_can_be_listed(user)
    with transaction(pool) as conn:
        for _ in range(NICKNAME_ATTEMPTS):
            try:
                with conn.transaction():
                    db.set_nickname(conn, user.id, generate())
                return _settings(conn, user)
            except pg_errors.UniqueViolation as error:
                if error.diag.constraint_name != NICKNAME_INDEX:
                    raise
    raise HttpError(503, "TRY_AGAIN", "Could not make a nickname")


# List or hide a player. shown_org_id is the board the page described;
# listing is refused if that is no longer the player's board.
def set_listed(
    pool: ConnectionPool,
    user: Actor,
    listed: bool,
    shown_org_id: UUID | None,
) -> dict:
    check_can_be_listed(user)
    with transaction(pool) as conn:
        if listed:
            mine = _settings(conn, user, lock=True)
            # Again, on the locked row: a promotion may have just landed
            check_can_be_listed(Actor(user.id, mine["role"], None))
            check_same_audience(shown_org_id, mine["board_org_id"])
            check_has_nickname(mine["nickname"])
        db.set_listed(conn, user.id, listed)
        return _settings(conn, user)


# --- The university's switch ---


# Turn the caller's university board on or off; returns the org
def set_org_enabled(pool: ConnectionPool, user: Actor, enabled: bool) -> dict:
    try:
        with transaction(pool) as conn:
            db.set_org_enabled(conn, user.organization_id, user.id, enabled)
    except pg_errors.Error as error:
        # The function re-checks everything; map its refusals
        if error.sqlstate == PROTECTED_ORG_STATE:
            raise DomainError(
                "PROTECTED_ORG",
                "The internal organisation has no leaderboard",
            ) from None
        if error.sqlstate == MISSING_ORG_STATE:
            raise not_found("Organisation") from None
        if error.sqlstate == NOT_ADMIN_STATE:
            raise HttpError(
                403, "FORBIDDEN", "Organisation admins only"
            ) from None
        raise
    return members.own_org(pool, user)
