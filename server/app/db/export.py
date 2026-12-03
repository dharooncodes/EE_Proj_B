# Author:      Wajid Ali Saleem Chaudhry
# Description: Read-only queries behind the personal data export (H1):
#              every row that is about the user, one query per kind.

from uuid import UUID

from psycopg import Connection


# The users row with the org's name, or None if it is gone
def find_profile(conn: Connection, user_id: UUID) -> dict | None:
    return conn.execute(
        """
        select u.id, u.email, u.display_name, u.pronouns, u.role,
               u.organization_id, o.name as organization_name,
               u.created_at, u.accepted_terms_at, u.terms_version,
               u.age_confirmed_at, u.confirmed_min_age,
               u.last_active_at, u.retention_warned_at,
               u.ecg_enabled, u.font,
               u.leaderboard_nickname, u.leaderboard_opt_in_at
          from users u
          left join organizations o on o.id = u.organization_id
         where u.id = %(user_id)s
        """,
        {"user_id": user_id},
    ).fetchone()


# Every attempt with its case title and submitted answer, oldest first
def find_sessions(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select s.id, s.case_id, c.title as case_title, s.attempt,
               s.is_practice, s.status, s.started_at, s.completed_at,
               s.revealed_at, s.moves_remaining, s.starting_points,
               s.points_remaining,
               h.name as answer, sub.confidence_level, sub.is_correct,
               sub.score_delta, sub.submitted_at
          from player_sessions s
          join cases c on c.id = s.case_id
          left join submissions sub on sub.session_id = s.id
          left join hypothesis_categories h
            on h.id = sub.hypothesis_category_id
         where s.user_id = %(user_id)s
         order by s.started_at, s.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Investigations the user spent moves on, in the order taken
def find_actions(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select a.session_id, ia.label, ia.kind, a.spent_at
          from session_actions a
          join player_sessions s on s.id = a.session_id
          join investigation_actions ia
            on ia.id = a.investigation_action_id
         where s.user_id = %(user_id)s
         order by a.spent_at, ia.position
        """,
        {"user_id": user_id},
    ).fetchall()


# Notes the user wrote during their attempts
def find_notes(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select n.session_id, n.body, n.created_at, n.updated_at
          from session_notes n
          join player_sessions s on s.id = n.session_id
         where s.user_id = %(user_id)s
         order by n.created_at, n.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Questions the user asked during their attempts
def find_questions(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select q.session_id, q.body, q.asked_at
          from session_questions q
          join player_sessions s on s.id = q.session_id
         where s.user_id = %(user_id)s
         order by q.asked_at, q.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Changes to the user's own role or org. Who made each one is reduced
# to "you or someone else": the other person's id is their data.
def find_role_changes(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select r.from_role, r.to_role, r.reason, r.changed_at,
               r.from_org_id, fo.name as from_org_name,
               r.to_org_id, tor.name as to_org_name,
               coalesce(r.changed_by = r.user_id, false)
                 as changed_by_self
          from role_changes r
          left join organizations fo on fo.id = r.from_org_id
          left join organizations tor on tor.id = r.to_org_id
         where r.user_id = %(user_id)s
         order by r.changed_at, r.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Case status changes the user made (submits, approvals, publishes)
def find_status_changes(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select sc.case_id, c.title as case_title, sc.from_status,
               sc.to_status, sc.note, sc.attested_no_phi, sc.changed_at
          from case_status_changes sc
          join cases c on c.id = sc.case_id
         where sc.changed_by = %(user_id)s
         order by sc.changed_at, sc.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Problem reports the user filed on cases (H5), with how they ended
def find_case_reports(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select r.case_id, c.title as case_title, r.category, r.details,
               r.status, r.resolution_note, r.created_at, r.resolved_at
          from case_reports r
          join cases c on c.id = r.case_id
         where r.reporter_id = %(user_id)s
         order by r.created_at, r.id
        """,
        {"user_id": user_id},
    ).fetchall()


# Every time the user accepted the terms, oldest first (L1)
def find_terms_acceptances(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select terms_version, confirmed_min_age, accepted_at
          from terms_acceptances
         where user_id = %(user_id)s
         order by accepted_at, id
        """,
        {"user_id": user_id},
    ).fetchall()


# Cases the user is recorded as the author of
def find_authored_cases(conn: Connection, user_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select id, title, status, created_at
          from cases
         where created_by = %(user_id)s
         order by created_at, id
        """,
        {"user_id": user_id},
    ).fetchall()
