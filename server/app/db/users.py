# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for the users table and the player_stats view.

from datetime import timedelta
from uuid import UUID

from psycopg import Connection

# Display name, falling back to email, of the users row aliased u
USER_NAME = "coalesce(u.display_name, u.email)"

# The same as staff of the org %(org_id)s may see it: people outside
# that org get a label, never their name or email ("Former staff" of
# the university or of ours). A null org_id is an internal admin, who
# sees every name. Null if the account is gone.
STAFF_NAME = f"""
    case when u.id is null then null
         when %(org_id)s::uuid is null
              or u.organization_id = %(org_id)s then {USER_NAME}
         when exists (
                select from organizations uo
                 where uo.id = u.organization_id and uo.type = 'internal'
              ) then 'Internal reviewer'
         else 'Former staff' end
"""


# Profile with role and org (S3), or None if not yet created.
# mfa_enrolled: the account has a verified authenticator (M4); the
# terms and age fields decide whether it must accept again (L1)
def find_user(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        """
        select id, role, organization_id, email, accepted_terms_at,
               terms_version, confirmed_min_age, last_active_at,
               app_private.mfa_enrolled(id) as mfa_enrolled
          from users
         where id = %(user_id)s
        """,
        {"user_id": user_id},
    ).fetchone()


# Create the caller's profile as a player with no org (S4), or just
# refresh the email of an existing one. True if a row was created.
def create_player(
    conn: Connection,
    user_id: UUID,
    email: str,
    confirmed_min_age: int,
    terms_version: str,
) -> bool:
    row = conn.execute(
        """
        insert into users (
          id, role, organization_id, email, accepted_terms_at,
          terms_version, age_confirmed_at, confirmed_min_age
        )
        values (
          %(user_id)s, 'player', null, %(email)s, now(),
          %(terms_version)s, now(), %(confirmed_min_age)s
        )
        on conflict (id) do update set email = excluded.email
        returning (xmax = 0) as created
        """,
        {
            "user_id": user_id,
            "email": email,
            "confirmed_min_age": confirmed_min_age,
            "terms_version": terms_version,
        },
    ).fetchone()
    return row["created"]


# Record that the user accepted terms_version and confirmed
# confirmed_min_age just now (L1); the history row is written by a
# trigger
def accept_terms(
    conn: Connection,
    user_id: UUID,
    terms_version: str,
    confirmed_min_age: int,
) -> None:
    conn.execute(
        "select app_private.accept_terms("
        "%(user_id)s, %(terms_version)s, %(confirmed_min_age)s::smallint)",
        {
            "user_id": user_id,
            "terms_version": terms_version,
            "confirmed_min_age": confirmed_min_age,
        },
    )


# Keep the stored email in step with the login's (Supabase changes it
# only after the user confirms the new address)
def refresh_email(conn: Connection, user_id: UUID, email: str) -> None:
    conn.execute(
        "update users set email = %s where id = %s and email <> %s",
        [email, user_id, email],
    )


# Record that the user is active (S21): a newer last_active_at and no
# pending deletion warning. The guard keeps it to one write per
# `every` even if two requests race.
def touch_activity(conn: Connection, user_id: UUID, every: timedelta) -> None:
    conn.execute(
        """
        update users
           set last_active_at = now(), retention_warned_at = null
         where id = %(user_id)s
           and last_active_at < now() - %(every)s
        """,
        {"user_id": user_id, "every": every},
    )


# Does the sign-in account still exist? (Asked only when its profile
# is missing; the API can't read the auth schema itself.)
def account_exists(conn: Connection, user_id: UUID) -> bool:
    return conn.execute(
        "select app_private.account_exists(%s) as ok", [user_id]
    ).fetchone()["ok"]


# Delete the user's sign-in account and, by cascade, everything that
# is theirs (S21). Raises psycopg's DU001 error for the last internal
# admin.
def delete_account(conn: Connection, user_id: UUID) -> None:
    conn.execute("select app_private.delete_account(%s)", [user_id])


# SQLSTATEs app_private.reset_mfa raises besides DU004 (not an admin)
SELF_RESET_STATE = "DU006"
MFA_NOT_SET_UP_STATE = "DU007"
MISSING_USER_STATE = "DU008"


# Does the account have a verified authenticator? (M4)
def mfa_enrolled(conn: Connection, user_id: UUID) -> bool:
    return conn.execute(
        "select app_private.mfa_enrolled(%s) as ok", [user_id]
    ).fetchone()["ok"]


# Remove the target's authenticators and sessions, with an audit row
# (app_private.reset_mfa); returns the counts. Raises the DU00x states.
def reset_mfa(conn: Connection, target_id: UUID, actor_id: UUID) -> dict:
    return conn.execute(
        "select app_private.reset_mfa(%s, %s) as summary",
        [target_id, actor_id],
    ).fetchone()["summary"]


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
