# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for the users table and the player_stats view.

from uuid import UUID

from psycopg import Connection

# Display name, falling back to email, of the users row aliased u
USER_NAME = "coalesce(u.display_name, u.email)"


# Profile with role and org (S3), or None if not yet created
def find_user(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        """
        select id, role, organization_id, email, accepted_terms_at
          from users
         where id = %(user_id)s
        """,
        {"user_id": user_id},
    ).fetchone()


# Create the caller's profile as a player with no org (S4), or just
# refresh the email of an existing one. True if a row was created.
def create_player(conn: Connection, user_id: UUID, email: str) -> bool:
    row = conn.execute(
        """
        insert into users (
          id, role, organization_id, email, accepted_terms_at
        )
        values (%(user_id)s, 'player', null, %(email)s, now())
        on conflict (id) do update set email = excluded.email
        returning (xmax = 0) as created
        """,
        {"user_id": user_id, "email": email},
    ).fetchone()
    return row["created"]


# Keep the stored email in step with the login's (Supabase changes it
# only after the user confirms the new address)
def refresh_email(conn: Connection, user_id: UUID, email: str) -> None:
    conn.execute(
        "update users set email = %s where id = %s and email <> %s",
        [email, user_id, email],
    )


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
