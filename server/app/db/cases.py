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

# Columns a player may see in the case list
SUMMARY_COLUMNS = """
    c.id, c.title, c.summary, c.category, c.difficulty, c.visibility,
    c.starting_moves, c.hint_limit
"""


# Case library for a player in org_id (None = public only)
def list_visible_cases(conn: Connection, org_id: UUID | None) -> list[dict]:
    return conn.execute(
        f"""
        select {SUMMARY_COLUMNS}
          from cases c
         where {VISIBLE_CASE}
         order by c.title
        """,
        {"org_id": org_id},
    ).fetchall()


# One visible case with its patient, or None if missing or hidden
def find_visible_case(
    conn: Connection, case_id: UUID, org_id: UUID | None
) -> dict | None:
    return conn.execute(
        f"""
        select {SUMMARY_COLUMNS}, c.patient_name, c.patient_age,
               c.patient_sex, c.patient_occupation
          from cases c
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
