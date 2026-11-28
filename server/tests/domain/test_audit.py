# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for audit summaries (compliance H3): changed
#              field names and row counts, never values, and which role
#              changes are logged.

from dataclasses import replace
from datetime import UTC, datetime
from uuid import uuid4

from app.domain.audit import (
    case_create_summary,
    case_save_summary,
    role_change_summary,
)
from app.domain.models import (
    ActionRow,
    CaseDocument,
    HistoryRow,
    RoleChange,
    SymptomRow,
)

H1, H2, A1 = uuid4(), uuid4(), uuid4()

STORED = CaseDocument(
    title="Chest pain",
    summary="A short summary",
    discipline_id=uuid4(),
    difficulty="easy",
    visibility="org",
    starting_moves=10,
    hint_limit=2,
    correct_category_id=None,
    patient_name="Alex Doe",
    patient_age=54,
    patient_sex="male",
    history=(
        HistoryRow("Complaint", "Pain", id=H1),
        HistoryRow("Past", "None", id=H2),
    ),
    actions=(ActionRow("investigation", "ECG", 1, "ECG", "ST up", id=A1),),
    symptoms=(SymptomRow("Pain", revealed_by=str(A1), id=uuid4()),),
)

# --- Case saves ---


# Saving the same document changes nothing but the version
def test_unchanged_save():
    assert case_save_summary(STORED, STORED, 4) == {
        "fields": [],
        "sections": {},
        "version": 4,
    }


# Changed fields are named in API form, without their values
def test_changed_fields_named_not_valued():
    incoming = replace(STORED, title="New", patient_age=55)
    summary = case_save_summary(STORED, incoming, 2)
    assert summary["fields"] == ["title", "patientAge"]
    assert "New" not in str(summary)
    assert "55" not in str(summary)


# Added, edited and removed rows are counted per list
def test_row_counts():
    incoming = replace(
        STORED,
        history=(
            HistoryRow("Complaint", "Worse pain", id=H1),
            HistoryRow("Social", "Smoker", key="new-1"),
        ),
    )
    summary = case_save_summary(STORED, incoming, 3)
    assert summary["sections"] == {
        "history": {"added": 1, "changed": 1, "removed": 1}
    }
    assert "Smoker" not in str(summary)


# Moving a row counts as a change, as its position is saved
def test_reorder_is_a_change():
    first, second = STORED.history
    incoming = replace(STORED, history=(second, first))
    assert case_save_summary(STORED, incoming, 2)["sections"] == {
        "history": {"added": 0, "changed": 2, "removed": 0}
    }


# A new case records how many rows each list started with
def test_create_summary():
    assert case_create_summary(STORED) == {
        "sections": {
            "history": 2,
            "vitals": 0,
            "timeline": 0,
            "actions": 1,
            "symptoms": 1,
        },
        "version": 1,
    }


# --- Role changes ---

NOW = datetime(2026, 11, 28, tzinfo=UTC)


# A role change by an admin is summarised with roles and org ids
def test_admin_role_change_logged():
    user, admin, org = uuid4(), uuid4(), uuid4()
    change = RoleChange(
        user, admin, "player", "author", org, org, "promote", NOW
    )
    assert role_change_summary(change) == {
        "fromRole": "player",
        "toRole": "author",
        "fromOrgId": str(org),
        "toOrgId": str(org),
        "reason": "promote",
    }


# Leaving an org shows no destination org
def test_removal_has_no_target_org():
    user, admin, org = uuid4(), uuid4(), uuid4()
    change = RoleChange(
        user, admin, "author", "player", org, None, "remove", NOW
    )
    summary = role_change_summary(change)
    assert summary["toOrgId"] is None
    assert summary["fromOrgId"] == str(org)


# Joining or leaving by yourself is not an admin action
def test_self_change_not_logged():
    user, org = uuid4(), uuid4()
    change = RoleChange(user, user, "player", "player", None, org, "join", NOW)
    assert role_change_summary(change) is None
