# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for the users table and the player_stats view.

from uuid import UUID

from psycopg import Connection


# Profile with role and org (S3), or None if not yet created
def find_user(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        """
        select id, role, organization_id, accepted_terms_at
          from users
         where id = %(user_id)s
        """,
        {"user_id": user_id},
    ).fetchone()


# Create the caller's profile as a player with no org (S4). Returns
# True if a row was created, False if it already existed.
def create_player(conn: Connection, user_id: UUID) -> bool:
    cursor = conn.execute(
        """
        insert into users (id, role, organization_id, accepted_terms_at)
        values (%(user_id)s, 'player', null, now())
        on conflict (id) do nothing
        """,
        {"user_id": user_id},
    )
    return cursor.rowcount == 1


# Score, streak and completed count; zeros before the first attempt
def find_stats(conn: Connection, user_id: UUID) -> dict:
    row = conn.execute(
        """
        select total_score, current_streak, cases_completed
          from player_stats
         where user_id = %(user_id)s
        """,
        {"user_id": user_id},
    ).fetchone()
    return row or {"total_score": 0, "current_streak": 0, "cases_completed": 0}
