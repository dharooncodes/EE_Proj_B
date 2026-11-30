# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries behind a university's export and deletion
#              (compliance H2): its members, cases and their progress.

from uuid import UUID

from psycopg import Connection

# SQLSTATEs app_private.delete_org raises
PROTECTED_ORG_STATE = "DU002"
MISSING_ORG_STATE = "DU003"
NOT_ADMIN_STATE = "DU004"

# Members of the org under export, as a reusable condition on user ids
MEMBER_IDS = "select id from users where organization_id = %(org_id)s"


# The org row, locked for this transaction when lock=True, or None
def find_org(conn: Connection, org_id: UUID, lock: bool = False) -> dict:
    return conn.execute(
        f"""
        select id, name, type, created_at, retention_idle_days,
               leaderboard_enabled
          from organizations
         where id = %(org_id)s {"for update" if lock else ""}
        """,
        {"org_id": org_id},
    ).fetchone()


# Every member with their profile fields, by email
def find_members(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select u.id, u.email, u.display_name, u.pronouns, u.role,
               u.created_at, u.last_active_at,
               (select max(r.changed_at) from role_changes r
                 where r.user_id = u.id and r.to_org_id = u.organization_id
                   and r.from_org_id is distinct from r.to_org_id)
                 as joined_at
          from users u
         where u.organization_id = %(org_id)s
         order by u.email, u.id
        """,
        {"org_id": org_id},
    ).fetchall()


# The org's cases, oldest first: id, created_at, and the author's id
# when the author is a member (null otherwise or once deleted)
def find_cases(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select id, created_at,
               case when created_by in ({MEMBER_IDS})
                    then created_by end as created_by
          from cases where organization_id = %(org_id)s
         order by created_at, id
        """,
        {"org_id": org_id},
    ).fetchall()


# A case's status changes. Who made each one is given only when they
# are a member: anyone else (an internal reviewer) is not the
# university's data.
def find_status_changes(
    conn: Connection, org_id: UUID, case_id: UUID
) -> list[dict]:
    return conn.execute(
        f"""
        select h.from_status, h.to_status, h.changed_at, h.note,
               h.attested_no_phi,
               case when h.changed_by in ({MEMBER_IDS})
                    then h.changed_by end as changed_by
          from case_status_changes h
         where h.case_id = %(case_id)s
         order by h.changed_at, h.id
        """,
        {"org_id": org_id, "case_id": case_id},
    ).fetchall()


# Every attempt by a member, on any case, with its answer
def find_member_attempts(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select s.id, s.user_id, s.case_id, c.title as case_title,
               s.attempt, s.is_practice, s.status, s.started_at,
               s.completed_at, s.revealed_at, s.moves_remaining,
               s.starting_points, s.points_remaining,
               h.name as answer, sub.confidence_level, sub.is_correct,
               sub.score_delta, sub.submitted_at
          from player_sessions s
          join cases c on c.id = s.case_id
          left join submissions sub on sub.session_id = s.id
          left join hypothesis_categories h
            on h.id = sub.hypothesis_category_id
         where s.user_id in ({MEMBER_IDS})
         order by s.user_id, s.started_at, s.id
        """,
        {"org_id": org_id},
    ).fetchall()


# Moves members made, in the order taken
def find_member_actions(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select a.session_id, ia.label, ia.kind, a.spent_at
          from session_actions a
          join player_sessions s on s.id = a.session_id
          join investigation_actions ia
            on ia.id = a.investigation_action_id
         where s.user_id in ({MEMBER_IDS})
         order by a.spent_at, ia.position
        """,
        {"org_id": org_id},
    ).fetchall()


# Notes members wrote during their attempts
def find_member_notes(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select n.session_id, n.body, n.created_at, n.updated_at
          from session_notes n
          join player_sessions s on s.id = n.session_id
         where s.user_id in ({MEMBER_IDS})
         order by n.created_at, n.id
        """,
        {"org_id": org_id},
    ).fetchall()


# Questions members asked during their attempts
def find_member_questions(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select q.session_id, q.body, q.asked_at
          from session_questions q
          join player_sessions s on s.id = q.session_id
         where s.user_id in ({MEMBER_IDS})
         order by q.asked_at, q.id
        """,
        {"org_id": org_id},
    ).fetchall()


# Per org case, how often non-members played it (counts only: those
# players are not the university's data)
def find_outside_plays(conn: Connection, org_id: UUID) -> list[dict]:
    return conn.execute(
        f"""
        select c.id as case_id, c.title as case_title,
               count(s.id) as attempts,
               count(distinct s.user_id) as players
          from cases c
          join player_sessions s on s.case_id = c.id
         where c.organization_id = %(org_id)s
           and s.user_id not in ({MEMBER_IDS})
         group by c.id, c.title
         order by c.title, c.id
        """,
        {"org_id": org_id},
    ).fetchall()


# Delete the org with its cases and members (app_private.delete_org);
# returns its summary. Raises psycopg errors with the DU00x states.
def delete_org(conn: Connection, org_id: UUID, actor_id: UUID) -> dict:
    return conn.execute(
        "select app_private.delete_org(%s, %s) as summary",
        [org_id, actor_id],
    ).fetchone()["summary"]
