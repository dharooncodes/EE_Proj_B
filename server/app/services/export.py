# Author:      Wajid Ali Saleem Chaudhry
# Description: Personal data export (H1, GDPR Art. 15 and 20): gather
#              everything stored about the caller into one document,
#              read from a single consistent snapshot.

import base64
from collections import defaultdict
from uuid import UUID

from psycopg_pool import ConnectionPool

from app.api.errors import not_found
from app.db import audit
from app.db import export as db
from app.db.members import find_avatar
from app.db.pool import transaction
from app.domain.models import Actor
from app.services.clock import utc_now

# Shown at the top of the file so it explains itself
ABOUT = [
    "This file holds the personal data Diagnosis Unknown stores about"
    " you, as of exportedAt.",
    "Your password is never stored in a readable form, so it is not"
    " included. Records held by our login service (sign-in times, and"
    " security logs with IP addresses kept for 90 days) are not in this"
    " file either; ask us for them if you need them.",
    "Cases are fictional teaching material. Only their ids and titles"
    " appear, to show which cases your attempts and changes belong to.",
    "Where someone else changed your role or university, changedBySelf"
    " is false; their identity is their own personal data.",
]


# {"id", "name"} for an org, or None when there is no org
def _org(org_id: UUID | None, name: str | None) -> dict | None:
    return None if org_id is None else {"id": org_id, "name": name}


# Rows grouped into lists by their session_id
def _by_session(rows: list[dict]) -> dict[UUID, list[dict]]:
    grouped: dict[UUID, list[dict]] = defaultdict(list)
    for row in rows:
        grouped[row.pop("session_id")].append(row)
    return grouped


# The users row as the export's profile section
def _profile(row: dict) -> dict:
    return {
        **row,
        "organization": _org(row["organization_id"], row["organization_name"]),
        "settings": {"ecg_enabled": row["ecg_enabled"], "font": row["font"]},
    }


# One attempt with its moves, answer, notes and questions
def _session(row: dict, actions, notes, questions) -> dict:
    submission = None
    if row["submitted_at"] is not None:
        submission = {
            "answer": row["answer"],
            "confidence": row["confidence_level"],
            "is_correct": row["is_correct"],
            "score_delta": row["score_delta"],
            "submitted_at": row["submitted_at"],
        }
    return {
        **row,
        "case": {"id": row["case_id"], "title": row["case_title"]},
        "actions": actions.get(row["id"], []),
        "submission": submission,
        "notes": notes.get(row["id"], []),
        "questions": questions.get(row["id"], []),
    }


# Everything stored about the user, shaped as DataExport; the export
# is recorded in the audit log in the same transaction (H19)
def export_data(pool: ConnectionPool, user: Actor) -> dict:
    user_id = user.id
    with transaction(pool) as conn:
        # One snapshot for every query: a move made mid-export can't
        # leave the file with an action whose attempt is missing
        conn.execute("set transaction isolation level repeatable read")
        profile = db.find_profile(conn, user_id)
        if profile is None:
            raise not_found("Profile")
        avatar = find_avatar(conn, user_id)
        sessions = db.find_sessions(conn, user_id)
        actions = _by_session(db.find_actions(conn, user_id))
        notes = _by_session(db.find_notes(conn, user_id))
        questions = _by_session(db.find_questions(conn, user_id))
        role_changes = db.find_role_changes(conn, user_id)
        status_changes = db.find_status_changes(conn, user_id)
        authored = db.find_authored_cases(conn, user_id)
        reports = db.find_case_reports(conn, user_id)
        acceptances = db.find_terms_acceptances(conn, user_id)
        audit.record(
            conn,
            user_id,
            "user.export",
            "user",
            None,
            user.organization_id,
            {},
        )

    return {
        "exported_at": utc_now(),
        "about": ABOUT,
        "profile": _profile(profile),
        "avatar": avatar
        and {
            "content_type": avatar["content_type"],
            "updated_at": avatar["updated_at"],
            "data_base64": base64.b64encode(avatar["data"]).decode("ascii"),
        },
        "sessions": [
            _session(row, actions, notes, questions) for row in sessions
        ],
        "role_changes": [
            {
                **row,
                "from_organization": _org(
                    row["from_org_id"], row["from_org_name"]
                ),
                "to_organization": _org(row["to_org_id"], row["to_org_name"]),
            }
            for row in role_changes
        ],
        "case_status_changes": [
            {
                **row,
                "case": {"id": row["case_id"], "title": row["case_title"]},
                "attested_no_patient_info": row["attested_no_phi"],
            }
            for row in status_changes
        ],
        "authored_cases": authored,
        "case_reports": [
            {
                **row,
                "case": {"id": row["case_id"], "title": row["case_title"]},
            }
            for row in reports
        ],
        "terms_acceptances": acceptances,
    }
