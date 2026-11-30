# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries behind the leaderboards (compliance M1). A board
#              row is a nickname and a score: nothing else about a
#              player is ever selected for it.

from datetime import datetime
from uuid import UUID

from psycopg import Connection


# The caller's role, nickname, opt-in time and organisation (with its
# type and board switch; all null for a user with no organisation).
# lock=True holds the users row, so no move can happen until the
# transaction ends.
def find_settings(
    conn: Connection, user_id: UUID, lock: bool = False
) -> dict | None:
    return conn.execute(
        f"""
        select u.role, u.leaderboard_nickname as nickname,
               u.leaderboard_opt_in_at as opt_in_at,
               o.id as org_id, o.type as org_type,
               o.leaderboard_enabled as org_enabled
          from users u
          left join organizations o on o.id = u.organization_id
         where u.id = %s {"for no key update of u" if lock else ""}
        """,
        [user_id],
    ).fetchone()


# Listed players of one board (org_id None = the public board) ranked by
# score from scored attempts submitted since `since` (None = all time).
# Returns the top `top` rows plus the viewer's own if it falls below.
def board_rows(
    conn: Connection,
    org_id: UUID | None,
    since: datetime | None,
    viewer_id: UUID,
    top: int,
) -> list[dict]:
    return conn.execute(
        """
        with scores as (
          select u.id, u.leaderboard_nickname as nickname,
                 sum(sub.score_delta)::int as score
            from users u
            join player_sessions ps on ps.user_id = u.id
            join submissions sub on sub.session_id = ps.id
           where u.role = 'player'
             and u.leaderboard_opt_in_at is not null
             and u.organization_id is not distinct from %(org_id)s::uuid
             and not ps.is_practice
             and ps.status <> 'in_progress'
             and (
               %(since)s::timestamptz is null
               or sub.submitted_at >= %(since)s::timestamptz
             )
           group by u.id
          having sum(sub.score_delta) > 0
        ),
        ranked as (
          select id, nickname, score,
                 rank() over (order by score desc)::int as rank,
                 row_number() over (order by score desc, nickname) as place
            from scores
        )
        select rank, nickname, score, id = %(viewer_id)s as is_me
          from ranked
         where place <= %(top)s or id = %(viewer_id)s
         order by place
        """,
        {
            "org_id": org_id,
            "since": since,
            "viewer_id": viewer_id,
            "top": top,
        },
    ).fetchall()


# Give the user this nickname; UniqueViolation if someone else has it
def set_nickname(conn: Connection, user_id: UUID, nickname: str) -> None:
    conn.execute(
        "update users set leaderboard_nickname = %s where id = %s",
        [nickname, user_id],
    )


# List or hide the user. Listing again keeps the first consent time.
def set_listed(conn: Connection, user_id: UUID, listed: bool) -> None:
    conn.execute(
        """
        update users
           set leaderboard_opt_in_at = case
                 when %(listed)s
                 then coalesce(leaderboard_opt_in_at, now())
               end
         where id = %(user_id)s
        """,
        {"user_id": user_id, "listed": listed},
    )


# Turn a university's board on or off through
# app_private.set_org_leaderboard, which checks the actor and audits it.
# Raises psycopg errors with the DU00x states.
def set_org_enabled(
    conn: Connection, org_id: UUID, actor_id: UUID, enabled: bool
) -> None:
    conn.execute(
        "select app_private.set_org_leaderboard(%s, %s, %s)",
        [org_id, actor_id, enabled],
    )
