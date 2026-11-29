# Author:      Wajid Ali Saleem Chaudhry
# Description: Read queries for playable cases. Every query filters by
#              the visibility rule (S7) and none of them selects
#              correct_category_id or unspent results (S8).

from uuid import UUID

from psycopg import Connection

# SQL condition: case c is published, and either public or owned by
# the caller's org (%(org_id)s). A player with no org passes None,
# which never equals an org id.
VISIBLE_CASE = """
    c.status = 'published'
    and (c.visibility = 'public' or c.organization_id = %(org_id)s)
"""

# Columns a player may see in the case list; needs the join below
SUMMARY_COLUMNS = """
    c.id, c.title, c.summary,
    json_build_object('slug', d.slug, 'name', d.name) as discipline,
    c.difficulty, c.visibility, c.starting_moves, c.hint_limit
"""

# Cases with their discipline (every case has one)
CASES_WITH_DISCIPLINE = """
    cases c join disciplines d on d.id = c.discipline_id
"""


# Case library for a player in org_id (None = public only), optionally
# one discipline's cases. An unknown slug simply matches nothing.
def list_visible_cases(
    conn: Connection, org_id: UUID | None, discipline: str | None = None
) -> list[dict]:
    return conn.execute(
        f"""
        select {SUMMARY_COLUMNS}
          from {CASES_WITH_DISCIPLINE}
         where {VISIBLE_CASE}
           and (%(discipline)s::text is null or d.slug = %(discipline)s)
         order by c.title
        """,
        {"org_id": org_id, "discipline": discipline},
    ).fetchall()


# Every discipline in grid order, with how many cases the player in
# org_id can see in it (hidden cases are never counted, S7) and how
# many of those user_id has diagnosed correctly (practice runs aside)
def list_disciplines(
    conn: Connection, org_id: UUID | None, user_id: UUID
) -> list[dict]:
    return conn.execute(
        f"""
        select d.id, d.slug, d.name,
               count(c.id)::int as case_count,
               count(c.id) filter (
                 where exists (
                   select 1
                     from player_sessions ps
                     join submissions s on s.session_id = ps.id
                    where ps.case_id = c.id
                      and ps.user_id = %(user_id)s
                      and not ps.is_practice
                      and s.is_correct
                 )
               )::int as solved_count
          from disciplines d
          left join cases c
            on c.discipline_id = d.id and {VISIBLE_CASE}
         group by d.id
         order by d.position
        """,
        {"org_id": org_id, "user_id": user_id},
    ).fetchall()


# One visible case with its patient and credit line (H6), or None if
# missing or hidden
def find_visible_case(
    conn: Connection, case_id: UUID, org_id: UUID | None
) -> dict | None:
    return conn.execute(
        f"""
        select {SUMMARY_COLUMNS}, c.patient_name, c.patient_age,
               c.patient_sex, c.patient_occupation,
               o.name as organization_name, c.clinical_reviewer_name,
               c.clinical_reviewer_credentials, c.clinical_reviewed_on
          from {CASES_WITH_DISCIPLINE}
          join organizations o on o.id = c.organization_id
         where {VISIBLE_CASE} and c.id = %(case_id)s
        """,
        {"org_id": org_id, "case_id": case_id},
    ).fetchone()


# What is shown before any move: history, vitals, story, the action
# menu (labels and costs only) and symptoms known from the start
def find_case_content(conn: Connection, case_id: UUID) -> dict:
    params = {"case_id": case_id}

    # All rows of one query for this case
    def rows(sql: str) -> list[dict]:
        return conn.execute(sql, params).fetchall()

    return {
        "history": rows(
            """
            select section, body from patient_history
             where case_id = %(case_id)s order by position
            """
        ),
        "vitals": rows(
            """
            select label, value, unit from vital_signs
             where case_id = %(case_id)s order by position
            """
        ),
        "timeline": rows(
            """
            select source, story_day,
                   to_char(story_time, 'HH24:MI') as story_time, body
              from timeline_events
             where case_id = %(case_id)s
             order by story_day, story_time nulls first, id
            """
        ),
        "actions": rows(
            """
            select id, kind, label, cost from investigation_actions
             where case_id = %(case_id)s order by position
            """
        ),
        "symptoms": rows(
            """
            select name, is_key_symptom from symptoms
             where case_id = %(case_id)s
               and revealed_by_action_id is null
             order by name
            """
        ),
    }


# Answer options for the Decision Panel (shared by every case)
def list_hypothesis_categories(conn: Connection) -> list[dict]:
    return conn.execute(
        "select id, slug, name from hypothesis_categories order by name"
    ).fetchall()
