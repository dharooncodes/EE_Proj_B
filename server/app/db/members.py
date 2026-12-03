# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for organisations and their members — profiles,
#              join codes, role changes and their audit rows (S4), and
#              the platform counts for admins.

from uuid import UUID

from psycopg import Connection

from app.db.users import USER_NAME
from app.domain.models import RoleChange

# A user's org as {id, name}, or null; needs "left join organizations o"
ORG_REF = """
    case when o.id is null then null
         else json_build_object('id', o.id, 'name', o.name) end
"""

# --- Users ---


# A profile with its org, or None
def find_profile(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        f"""
        select u.id, u.role, u.organization_id, u.email, u.display_name,
               u.pronouns, u.accepted_terms_at, u.terms_version,
               u.confirmed_min_age, u.ecg_enabled, u.font,
               a.updated_at as avatar_updated_at,
               app_private.mfa_enrolled(u.id) as mfa_enrolled,
               {ORG_REF} as organization
          from users u
          left join organizations o on o.id = u.organization_id
          left join user_avatars a on a.user_id = u.id
         where u.id = %s
        """,
        [user_id],
    ).fetchone()


# A user's role and org, locked for this transaction, or None
def lock_user(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        "select id, role, organization_id from users where id = %s for update",
        [user_id],
    ).fetchone()


# Internal admins other than user_id (call with the admin lock held)
def count_other_admins(conn: Connection, user_id: UUID) -> int:
    return conn.execute(
        "select count(*) as n from users where role = 'admin' and id <> %s",
        [user_id],
    ).fetchone()["n"]


# Users with this email (any case): normally one, but stored emails
# are copies and may briefly lag behind a change
def find_users_by_email(conn: Connection, email: str) -> list[dict]:
    return conn.execute(
        "select id, role, organization_id from users"
        " where lower(email) = lower(%s)",
        [email],
    ).fetchall()


# Set a user's display name (None clears it)
def set_display_name(conn: Connection, user_id: UUID, name: str | None) -> None:
    conn.execute(
        "update users set display_name = %s where id = %s", [name, user_id]
    )


# Set a user's pronouns (None clears them)
def set_pronouns(conn: Connection, user_id: UUID, pronouns: str | None) -> None:
    conn.execute(
        "update users set pronouns = %s where id = %s", [pronouns, user_id]
    )


# Store (or replace) a user's profile picture
def save_avatar(
    conn: Connection, user_id: UUID, content_type: str, data: bytes
) -> None:
    conn.execute(
        """
        insert into user_avatars (user_id, content_type, data)
        values (%(id)s, %(type)s, %(data)s)
        on conflict (user_id) do update
           set content_type = excluded.content_type,
               data = excluded.data,
               updated_at = now()
        """,
        {"id": user_id, "type": content_type, "data": data},
    )


# A user's profile picture {content_type, data, updated_at}, or None
def find_avatar(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        """
        select content_type, data, updated_at
          from user_avatars where user_id = %s
        """,
        [user_id],
    ).fetchone()


# Remove a user's profile picture (nothing happens if there is none)
def delete_avatar(conn: Connection, user_id: UUID) -> None:
    conn.execute("delete from user_avatars where user_id = %s", [user_id])


# Change a user's display settings; a None leaves that one as it is
def set_settings(
    conn: Connection,
    user_id: UUID,
    ecg_enabled: bool | None,
    font: str | None,
) -> None:
    conn.execute(
        """
        update users
           set ecg_enabled = coalesce(%(ecg)s, ecg_enabled),
               font = coalesce(%(font)s, font)
         where id = %(id)s
        """,
        {"ecg": ecg_enabled, "font": font, "id": user_id},
    )


# Apply a role change and record it in the same transaction (S4)
def save_role_change(conn: Connection, change: RoleChange) -> None:
    conn.execute(
        "update users set role = %s, organization_id = %s where id = %s",
        [change.to_role, change.to_org_id, change.user_id],
    )
    conn.execute(
        """
        insert into role_changes (
          user_id, changed_by, from_role, to_role, from_org_id,
          to_org_id, reason, changed_at
        ) values (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        [
            change.user_id,
            change.changed_by,
            change.from_role,
            change.to_role,
            change.from_org_id,
            change.to_org_id,
            change.reason,
            change.changed_at,
        ],
    )


# Members of one org (or just member_id), by name; joined_at is when
# they last arrived (null for accounts placed before audit records)
def list_members(
    conn: Connection, org_id: UUID, member_id: UUID | None = None
) -> list[dict]:
    return conn.execute(
        f"""
        select u.id, u.email, u.display_name, u.role,
               {USER_NAME} as name,
               (select max(r.changed_at) from role_changes r
                 where r.user_id = u.id and r.to_org_id = u.organization_id
                   and r.from_org_id is distinct from r.to_org_id)
                 as joined_at
          from users u
         where u.organization_id = %(org_id)s
           and (%(member_id)s::uuid is null or u.id = %(member_id)s)
         order by lower({USER_NAME}), u.id
        """,
        {"org_id": org_id, "member_id": member_id},
    ).fetchall()


# Users whose email or name contains query (all if None), a page at a
# time, with the total count for paging
def search_users(
    conn: Connection, query: str | None, limit: int, offset: int
) -> tuple[list[dict], int]:
    # Escape LIKE wildcards so "_" and "%" match themselves
    pattern = None
    if query:
        escaped = (
            query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        )
        pattern = f"%{escaped}%"
    where = """
        where %(pattern)s::text is null
           or u.email ilike %(pattern)s
           or u.display_name ilike %(pattern)s
    """
    params = {"pattern": pattern, "limit": limit, "offset": offset}
    rows = conn.execute(
        f"""
        select u.id, u.email, u.display_name, u.role,
               app_private.mfa_enrolled(u.id) as mfa_enrolled,
               {ORG_REF} as organization
          from users u left join organizations o on o.id = u.organization_id
          {where}
         order by lower(u.email), u.id
         limit %(limit)s offset %(offset)s
        """,
        params,
    ).fetchall()
    total = conn.execute(
        f"select count(*)::int as n from users u {where}", params
    ).fetchone()["n"]
    return rows, total


# --- Organisations ---


# One org with its code and member counts by role, or None
def find_org(conn: Connection, org_id: UUID) -> dict | None:
    return conn.execute(
        """
        select o.id, o.name, o.type, o.join_code, o.join_code_rotated_at,
               o.retention_idle_days,
               app_private.idle_days(o.id) as effective_idle_days,
               o.leaderboard_enabled,
               (select count(*)::int from users u
                 where u.organization_id = o.id) as member_count,
               coalesce(
                 (select json_object_agg(role, n) from (
                    select role, count(*)::int as n from users
                     where organization_id = o.id group by role
                  ) counts),
                 '{}'::json
               ) as role_counts
          from organizations o where o.id = %s
        """,
        [org_id],
    ).fetchone()


# An org as membership rules see it ({id, type}), or None
def find_org_type(conn: Connection, org_id: UUID) -> dict | None:
    return conn.execute(
        "select id, type from organizations where id = %s", [org_id]
    ).fetchone()


# The university using this join code, or None
def find_org_by_code(conn: Connection, code: str) -> dict | None:
    return conn.execute(
        "select id, type from organizations where join_code = %s", [code]
    ).fetchone()


# Every org with its member count, by name
def list_orgs(conn: Connection) -> list[dict]:
    return conn.execute(
        """
        select o.id, o.name, o.type, o.join_code, o.retention_idle_days,
               app_private.idle_days(o.id) as effective_idle_days,
               count(u.id)::int as member_count
          from organizations o
          left join users u on u.organization_id = o.id
         group by o.id
         order by lower(o.name)
        """
    ).fetchall()


# A new university with a join code; returns its id
def insert_university(conn: Connection, name: str, code: str) -> UUID:
    return conn.execute(
        """
        insert into organizations (name, type, join_code, join_code_rotated_at)
        values (%s, 'university', %s, now())
        returning id
        """,
        [name, code],
    ).fetchone()["id"]


# Give an org a new join code; the old one stops working at once
def set_join_code(conn: Connection, org_id: UUID, code: str) -> None:
    conn.execute(
        """
        update organizations
           set join_code = %s, join_code_rotated_at = now()
         where id = %s
        """,
        [code, org_id],
    )


# Set a university's idle period (None = platform default) through
# app_private.set_org_retention, which audits it and cancels pending
# warnings. Raises psycopg errors with the DU00x states.
def set_org_retention(
    conn: Connection, org_id: UUID, actor_id: UUID, days: int | None
) -> None:
    conn.execute(
        "select app_private.set_org_retention(%s, %s, %s::integer)",
        [org_id, actor_id, days],
    )


# --- Platform counts ---


# Orgs, users by role, cases by status and attempts in progress
def platform_stats(conn: Connection) -> dict:
    return conn.execute(
        """
        select
          (select count(*)::int from organizations) as organizations,
          coalesce((select json_object_agg(role, n) from (
             select role, count(*)::int as n from users group by role
           ) r), '{}'::json) as users,
          coalesce((select json_object_agg(status, n) from (
             select status, count(*)::int as n from cases group by status
           ) c), '{}'::json) as cases,
          (select count(*)::int from player_sessions
            where status = 'in_progress') as active_sessions
        """
    ).fetchone()
