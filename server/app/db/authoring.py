# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for the authoring API — case documents with
#              their answer, saves planned by the domain rules, status
#              changes and their audit rows (S12). Table and column
#              names are fixed here; only values are parameters (S14).

from datetime import date, datetime
from uuid import UUID

from psycopg import Connection

from app.db.users import STAFF_NAME
from app.domain.models import CaseDocument, SavePlan, StatusChange

# Case columns an author edits, in CaseDocument field order
CASE_FIELDS = (
    "title",
    "summary",
    "discipline_id",
    "difficulty",
    "visibility",
    "starting_moves",
    "hint_limit",
    "correct_category_id",
    "patient_name",
    "patient_age",
    "patient_sex",
    "patient_occupation",
)

# Clinical review columns (H6), read with every case row
REVIEW_FIELDS = (
    "clinical_reviewer_name",
    "clinical_reviewer_credentials",
    "clinical_reviewed_on",
    "clinical_reviewed_version",
    "content_changed_at",
    "content_version",
)

# --- Reads ---


# A case's own fields for the editor, plus org, status and whether it
# has ever been played; None if missing. Org scoping is the caller's.
def find_case(conn: Connection, case_id: UUID) -> dict | None:
    return conn.execute(
        f"""
        select c.id, c.organization_id, c.status, c.version,
               c.updated_at, {", ".join(f"c.{f}" for f in CASE_FIELDS)},
               json_build_object('id', o.id, 'name', o.name)
                 as organization,
               o.type = 'internal' as internal_org,
               c.public_consent_at,
               {", ".join(f"c.{f}" for f in REVIEW_FIELDS)},
               exists (
                 select from player_sessions s where s.case_id = c.id
               ) as has_attempts
          from cases c join organizations o on o.id = c.organization_id
         where c.id = %(case_id)s
        """,
        {"case_id": case_id},
    ).fetchone()


# The case row locked for this transaction, or None if missing
def lock_case(conn: Connection, case_id: UUID) -> dict | None:
    return conn.execute(
        f"""
        select id, organization_id, status, version,
               {", ".join(CASE_FIELDS)}, public_consent_at,
               {", ".join(REVIEW_FIELDS)},
               exists (
                 select from organizations o
                  where o.id = cases.organization_id
                    and o.type = 'internal'
               ) as internal_org,
               exists (
                 select from player_sessions s where s.case_id = cases.id
               ) as has_attempts
          from cases where id = %(case_id)s
           for update
        """,
        {"case_id": case_id},
    ).fetchone()


# Every child row of a case with its id, in document order
def find_children(conn: Connection, case_id: UUID) -> dict[str, list]:
    params = {"case_id": case_id}

    # All rows of one query for this case
    def rows(sql: str) -> list[dict]:
        return conn.execute(sql, params).fetchall()

    return {
        "history": rows(
            """
            select id, section, body from patient_history
             where case_id = %(case_id)s order by position
            """
        ),
        "vitals": rows(
            """
            select id, label, value, unit from vital_signs
             where case_id = %(case_id)s order by position
            """
        ),
        "timeline": rows(
            """
            select id, source, story_day,
                   to_char(story_time, 'HH24:MI') as story_time, body
              from timeline_events
             where case_id = %(case_id)s
             order by story_day, story_time nulls first, id
            """
        ),
        "actions": rows(
            """
            select id, kind, label, cost, result_title, result_body,
                   result_medical_detail
              from investigation_actions
             where case_id = %(case_id)s order by position
            """
        ),
        "symptoms": rows(
            """
            select s.id, s.name, s.is_key_symptom,
                   s.revealed_by_action_id as revealed_by
              from symptoms s
              left join investigation_actions a
                on a.id = s.revealed_by_action_id
             where s.case_id = %(case_id)s
             order by a.position nulls first, s.name
            """
        ),
    }


# Cases of one org (None = every org), optionally in one status,
# most recently edited first
def list_cases(
    conn: Connection, org_id: UUID | None, status: str | None
) -> list[dict]:
    return conn.execute(
        f"""
        select c.id, c.title, c.status, c.visibility, c.version,
               c.updated_at,
               json_build_object('slug', d.slug, 'name', d.name)
                 as discipline,
               json_build_object('id', o.id, 'name', o.name)
                 as organization,
               {STAFF_NAME} as author_name,
               o.type = 'internal' as internal_org,
               c.public_consent_at, c.clinical_reviewed_on,
               c.clinical_reviewed_version, c.content_version,
               exists (
                 select from player_sessions s where s.case_id = c.id
               ) as has_attempts
          from cases c
          join disciplines d on d.id = c.discipline_id
          join organizations o on o.id = c.organization_id
          left join users u on u.id = c.created_by
         where (%(org_id)s::uuid is null or c.organization_id = %(org_id)s)
           and (%(status)s::case_status is null or c.status = %(status)s)
         order by c.updated_at desc, c.id
        """,
        {"org_id": org_id, "status": status},
    ).fetchall()


# A case's status changes, oldest first, with who made them as staff
# of org_id may see it (None = internal admin)
def list_status_changes(
    conn: Connection, case_id: UUID, org_id: UUID | None
) -> list[dict]:
    return conn.execute(
        f"""
        select h.from_status, h.to_status, h.changed_at, h.note,
               h.attested_no_phi, {STAFF_NAME} as changed_by_name
          from case_status_changes h
          left join users u on u.id = h.changed_by
         where h.case_id = %(case_id)s
         order by h.changed_at, h.id
        """,
        {"case_id": case_id, "org_id": org_id},
    ).fetchall()


# The case's answer option, or None if it has none yet
def find_category(conn: Connection, category_id: UUID | None) -> dict | None:
    if category_id is None:
        return None
    return conn.execute(
        "select id, slug, name from hypothesis_categories where id = %s",
        [category_id],
    ).fetchone()


# True if discipline_id names a discipline
def discipline_exists(conn: Connection, discipline_id: UUID) -> bool:
    return conn.execute(
        "select exists (select from disciplines where id = %s) as found",
        [discipline_id],
    ).fetchone()["found"]


# --- Writes ---


# The document's case fields as query parameters
def _case_params(doc: CaseDocument) -> dict:
    return {field: getattr(doc, field) for field in CASE_FIELDS}


# New draft owned by org_id, written by user_id; returns its id
def insert_case(
    conn: Connection, org_id: UUID, user_id: UUID, doc: CaseDocument
) -> UUID:
    columns = ", ".join(CASE_FIELDS)
    values = ", ".join(f"%({field})s" for field in CASE_FIELDS)
    return conn.execute(
        f"""
        insert into cases (organization_id, created_by, {columns})
        values (%(org_id)s, %(user_id)s, {values})
        returning id
        """,
        {"org_id": org_id, "user_id": user_id} | _case_params(doc),
    ).fetchone()["id"]


# Overwrite the case's own fields and bump its version. changed =
# the save really changed the content, which voids an earlier review.
def update_case(
    conn: Connection, case_id: UUID, doc: CaseDocument, changed: bool
) -> None:
    assignments = ", ".join(f"{field} = %({field})s" for field in CASE_FIELDS)
    conn.execute(
        f"""
        update cases set {assignments}, version = version + 1,
               content_changed_at = case when %(changed)s then now()
                                         else content_changed_at end,
               content_version = case when %(changed)s then version + 1
                                      else content_version end
         where id = %(case_id)s
        """,
        {"case_id": case_id, "changed": changed} | _case_params(doc),
    )


# Tables whose rows the plan deletes, keyed by document list
CHILD_TABLES = {
    "history": "patient_history",
    "vitals": "vital_signs",
    "timeline": "timeline_events",
    "actions": "investigation_actions",
    "symptoms": "symptoms",
}


# Move every kept row out of the way of the unique (position, label,
# name) rules, which can't be deferred: reordering or swapping names
# would otherwise clash half-way through. Symptoms also drop their
# link first, so deleting an action can't cascade into a symptom the
# same save is re-pointing elsewhere.
def _park_rows(conn: Connection, case_id: UUID) -> None:
    for sql in (
        "update symptoms set revealed_by_action_id = null,"
        " name = id::text where case_id = %s",
        "update patient_history set position = -position where case_id = %s",
        "update vital_signs set position = -position where case_id = %s",
        "update investigation_actions set position = -position,"
        " label = id::text where case_id = %s",
    ):
        conn.execute(sql, [case_id])


# Insert or update one row; sets are (column, value) pairs. Returns
# the row's id (new or given).
def _write_row(
    conn: Connection,
    table: str,
    case_id: UUID,
    row_id: UUID | str | None,
    sets: dict,
) -> UUID:
    if row_id is None:
        columns = ", ".join(["case_id", *sets])
        values = ", ".join(["%(case_id)s", *(f"%({c})s" for c in sets)])
        sql = f"insert into {table} ({columns}) values ({values}) returning id"
    else:
        assignments = ", ".join(f"{c} = %({c})s" for c in sets)
        sql = f"""
            update {table} set {assignments}
             where id = %(row_id)s and case_id = %(case_id)s
            returning id
        """
    params = {"case_id": case_id, "row_id": row_id} | sets
    return conn.execute(sql, params).fetchone()["id"]


# Apply a planned save: delete what the plan drops, then write every
# row of the document in order (its place = its position). A symptom
# revealed by a new action finds it through the action's key.
def apply_plan(
    conn: Connection, case_id: UUID, doc: CaseDocument, plan: SavePlan
) -> None:
    _park_rows(conn, case_id)
    for list_name, table in CHILD_TABLES.items():
        deletes = list(getattr(plan, list_name).deletes)
        if deletes:
            conn.execute(
                f"delete from {table} where case_id = %s and id = any(%s)",
                [case_id, deletes],
            )

    for position, row in enumerate(doc.history, 1):
        _write_row(
            conn,
            "patient_history",
            case_id,
            row.id,
            {"section": row.section, "body": row.body, "position": position},
        )
    for position, row in enumerate(doc.vitals, 1):
        _write_row(
            conn,
            "vital_signs",
            case_id,
            row.id,
            {
                "label": row.label,
                "value": row.value,
                "unit": row.unit,
                "position": position,
            },
        )
    for row in doc.timeline:
        _write_row(
            conn,
            "timeline_events",
            case_id,
            row.id,
            {
                "source": row.source,
                "story_day": row.story_day,
                "story_time": row.story_time,
                "body": row.body,
            },
        )
    new_action_ids = {}
    for position, row in enumerate(doc.actions, 1):
        action_id = _write_row(
            conn,
            "investigation_actions",
            case_id,
            row.id,
            {
                "kind": row.kind,
                "label": row.label,
                "cost": row.cost,
                "result_title": row.result_title,
                "result_body": row.result_body,
                "result_medical_detail": row.result_medical_detail,
                "position": position,
            },
        )
        if row.key is not None:
            new_action_ids[row.key] = action_id
    for row in doc.symptoms:
        revealed_by = new_action_ids.get(row.revealed_by, row.revealed_by)
        _write_row(
            conn,
            "symptoms",
            case_id,
            row.id,
            {
                "name": row.name,
                "is_key_symptom": row.is_key_symptom,
                "revealed_by_action_id": revealed_by,
            },
        )


# Delete a case and (by cascade) its content
def delete_case(conn: Connection, case_id: UUID) -> None:
    conn.execute("delete from cases where id = %s", [case_id])


# Record the university admin's approval to share the case publicly
def save_public_consent(
    conn: Connection, case_id: UUID, user_id: UUID, at: datetime
) -> None:
    conn.execute(
        """
        update cases
           set public_consent_by = %s, public_consent_at = %s
         where id = %s
        """,
        [user_id, at, case_id],
    )


# Record who clinically reviewed the case, with what credentials, when,
# and the version they checked
def save_clinical_review(
    conn: Connection,
    case_id: UUID,
    name: str,
    credentials: str,
    reviewed_on: date,
    version: int,
) -> None:
    conn.execute(
        """
        update cases
           set clinical_reviewer_name = %s,
               clinical_reviewer_credentials = %s,
               clinical_reviewed_on = %s,
               clinical_reviewed_version = %s
         where id = %s
        """,
        [name, credentials, reviewed_on, version, case_id],
    )


# Move a case to a new status and record who did it (S12)
def save_status_change(
    conn: Connection, change: StatusChange, note: str | None
) -> None:
    conn.execute(
        "update cases set status = %s where id = %s",
        [change.to_status, change.case_id],
    )
    conn.execute(
        """
        insert into case_status_changes (
          case_id, from_status, to_status, changed_by, changed_at, note,
          attested_no_phi
        ) values (%s, %s, %s, %s, %s, %s, %s)
        """,
        [
            change.case_id,
            change.from_status,
            change.to_status,
            change.changed_by,
            change.changed_at,
            note,
            change.attested_no_phi,
        ],
    )
