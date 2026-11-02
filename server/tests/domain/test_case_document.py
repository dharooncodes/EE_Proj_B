# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for authored case documents — draft and
#              ready-for-review checks, and save planning with the
#              played-case lock.

from dataclasses import replace

import pytest

from app.domain.case_document import (
    check_draft,
    check_ready,
    draft_problems,
    plan_save,
    ready_problems,
)
from app.domain.errors import CaseProblemsError
from app.domain.models import (
    ActionRow,
    CaseDocument,
    HistoryRow,
    SymptomRow,
    TimelineRow,
    VitalRow,
)
from tests.domain.helpers import raises_domain

# --- Factories ---


# An investigation costing cost moves, stored as id unless new
def investigation(label, cost=1, id=None, key=None):
    return ActionRow(
        kind="investigation",
        label=label,
        cost=cost,
        result_title=f"{label} result",
        result_body="Findings",
        id=id,
        key=key,
    )


# A free consultant hint
def consult(label="Senior consultant", id=None, key=None):
    return ActionRow(
        kind="consult",
        label=label,
        cost=0,
        result_title="Advice",
        result_body="Think about the new medications",
        id=id,
        key=key,
    )


# A stored case that is complete and ready for review
def ready_case(**overrides):
    doc = CaseDocument(
        title="The cough",
        summary="A 67-year-old with a cough that won't quit.",
        discipline_id="disc-im",
        difficulty="medium",
        visibility="org",
        starting_moves=10,
        hint_limit=1,
        correct_category_id="cat-adr",
        patient_name="George Hargreaves",
        patient_age=67,
        patient_sex="Male",
        history=(HistoryRow("Presenting complaint", "Dry cough", id="h1"),),
        vitals=(VitalRow("HR", "52", "bpm", id="v1"),),
        timeline=(TimelineRow("nurse", 1, "Admitted", "08:00", id="t1"),),
        actions=(
            investigation("Bloods", id="a1"),
            investigation("ECG", cost=2, id="a2"),
            consult(id="a3"),
        ),
        symptoms=(
            SymptomRow("Dry cough", is_key_symptom=True, id="s1"),
            SymptomRow("Bradycardia", revealed_by="a2", id="s2"),
        ),
    )
    return replace(doc, **overrides)


# Symptoms that point at no action, for tests that swap the actions
PLAIN_SYMPTOMS = (SymptomRow("Dry cough", is_key_symptom=True),)


# The fields of a raised CaseProblemsError, for compact asserts
def problem_fields(error):
    return [problem.field for problem in error.problems]


# --- check_draft ---


# A complete case and a bare-bones draft both save
def test_draft_accepts_complete_and_empty_cases():
    check_draft(ready_case())
    check_draft(
        ready_case(
            summary="",
            correct_category_id=None,
            history=(),
            vitals=(),
            timeline=(),
            actions=(),
            symptoms=(),
        )
    )


# Each field the database insists on is reported by name
@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"title": "  "}, "title"),
        ({"patient_name": ""}, "patientName"),
        ({"patient_sex": " "}, "patientSex"),
        ({"patient_age": -1}, "patientAge"),
        ({"patient_age": 131}, "patientAge"),
        ({"starting_moves": 0}, "startingMoves"),
        ({"starting_moves": 31}, "startingMoves"),
        ({"hint_limit": 0}, "hintLimit"),
        ({"hint_limit": 3}, "hintLimit"),
    ],
)
def test_draft_case_fields(overrides, field):
    assert problem_fields_of(draft_problems(ready_case(**overrides))) == [field]


# The fields of a problem list
def problem_fields_of(problems):
    return [problem.field for problem in problems]


# Row rules: costs by kind, unique labels/names, day 1 or later,
# symptoms revealed only by this case's actions
@pytest.mark.parametrize(
    ("overrides", "fields"),
    [
        (
            {"timeline": (TimelineRow("doctor", 0, "Before admission"),)},
            ["timeline[0].storyDay"],
        ),
        (
            {"actions": (investigation("Bloods", cost=3), consult())},
            ["actions[0].cost"],
        ),
        (
            {"actions": (investigation("Bloods", cost=0), consult())},
            ["actions[0].cost"],
        ),
        (
            {"actions": (replace(consult(), cost=1),)},
            ["actions[0].cost"],
        ),
        (
            {"actions": (replace(consult(), kind="question"),)},
            ["actions[0].kind"],
        ),
        (
            {"actions": (investigation(" "),)},
            ["actions[0].label"],
        ),
        (
            {"actions": (investigation("ECG"), investigation(" ecg "))},
            ["actions[1].label"],
        ),
        (
            {"symptoms": (SymptomRow(""),)},
            ["symptoms[0].name"],
        ),
        (
            {"symptoms": (SymptomRow("Cough"), SymptomRow("COUGH"))},
            ["symptoms[1].name"],
        ),
        (
            {"symptoms": (SymptomRow("Cough", revealed_by="other-case"),)},
            ["symptoms[0].revealedBy"],
        ),
        (
            {
                "history": (
                    HistoryRow("A", "x", key="k1"),
                    HistoryRow("B", "y", key="k1"),
                )
            },
            ["history[1]"],
        ),
    ],
    ids=[
        "day-0",
        "cost-3",
        "cost-0",
        "paid-consult",
        "bad-kind",
        "blank-label",
        "same-label",
        "blank-name",
        "same-name",
        "foreign-reveal",
        "same-key",
    ],
)
def test_draft_row_rules(overrides, fields):
    # Start from symptoms that don't depend on the seeded actions
    doc = ready_case(**({"symptoms": PLAIN_SYMPTOMS} | overrides))
    assert problem_fields_of(draft_problems(doc)) == fields


# A symptom may point at an investigation added in the same save
def test_draft_reveal_by_new_action_key():
    doc = ready_case(
        actions=(investigation("CXR", key="new-cxr"),),
        symptoms=(SymptomRow("Crackles", revealed_by="new-cxr"),),
    )
    assert draft_problems(doc) == []


# Every problem comes back at once, under INVALID_CASE
def test_draft_reports_all_problems():
    doc = ready_case(title="", patient_age=200, hint_limit=5)
    with raises_domain("INVALID_CASE") as caught:
        check_draft(doc)
    assert problem_fields(caught.value) == [
        "title",
        "patientAge",
        "hintLimit",
    ]
    assert caught.value.message == "3 problems in this case"


# --- check_ready ---


# A complete case is ready
def test_ready_case_passes():
    check_ready(ready_case())
    assert ready_problems(ready_case()) == []


# Each missing piece is named
@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"summary": " "}, "summary"),
        ({"history": ()}, "history"),
        ({"vitals": ()}, "vitals"),
        ({"timeline": ()}, "timeline"),
        (
            {
                "actions": (investigation("Bloods"), consult()),
                "symptoms": PLAIN_SYMPTOMS,
            },
            "actions",
        ),
        ({"hint_limit": 2}, "actions"),
        ({"symptoms": (SymptomRow("Cough"),)}, "symptoms"),
        ({"correct_category_id": None}, "correctCategoryId"),
        ({"history": (HistoryRow("", "x"),)}, "history[0].section"),
        ({"history": (HistoryRow("Past", " "),)}, "history[0].body"),
        ({"vitals": (VitalRow(" ", "52"),)}, "vitals[0].label"),
        ({"vitals": (VitalRow("HR", ""),)}, "vitals[0].value"),
        ({"timeline": (TimelineRow("nurse", 1, ""),)}, "timeline[0].body"),
    ],
    ids=[
        "summary",
        "history",
        "vitals",
        "timeline",
        "one-investigation",
        "too-few-consults",
        "no-key-symptom",
        "answer",
        "history-section",
        "history-body",
        "vital-label",
        "vital-value",
        "timeline-body",
    ],
)
def test_ready_needs(overrides, field):
    assert problem_fields_of(ready_problems(ready_case(**overrides))) == [field]


# Investigation results must be written before review
def test_ready_needs_action_results():
    blank = replace(investigation("CXR"), result_title="", result_body=" ")
    actions = (*ready_case().actions, blank)
    assert problem_fields_of(ready_problems(ready_case(actions=actions))) == [
        "actions[3].resultTitle",
        "actions[3].resultBody",
    ]


# Messages count properly: one consult per free hint
def test_ready_consult_message():
    doc = ready_case(hint_limit=2)
    (problem,) = ready_problems(doc)
    assert problem.message == "Add at least 2 consults — one per free hint"
    single = ready_case(
        actions=(investigation("A"), investigation("B")),
        symptoms=PLAIN_SYMPTOMS,
    )
    (problem,) = ready_problems(single)
    assert problem.message == "Add at least 1 consult — one per free hint"


# Not-ready includes draft problems, under CASE_NOT_READY
def test_not_ready_includes_draft_problems():
    with raises_domain("CASE_NOT_READY") as caught:
        check_ready(ready_case(title="", vitals=()))
    assert problem_fields(caught.value) == ["title", "vitals"]
    assert caught.value.message == "2 problems in this case"
    assert isinstance(caught.value, CaseProblemsError)


# A single problem reads in the singular
def test_single_problem_message():
    with raises_domain("CASE_NOT_READY") as caught:
        check_ready(ready_case(vitals=()))
    assert caught.value.message == "1 problem in this case"


# --- plan_save ---


# Unchanged rows update, new rows insert, missing rows delete
def test_plan_inserts_updates_deletes():
    stored = ready_case()
    incoming = replace(
        stored,
        actions=(
            investigation("ECG", cost=2, id="a2"),  # kept, moved first
            investigation("CXR", key="new"),  # new
            consult(id="a3"),
        ),  # Bloods (a1) removed
        symptoms=(
            *stored.symptoms,
            SymptomRow("Crackles", revealed_by="new"),
        ),
    )
    plan = plan_save(stored, incoming, has_attempts=False)
    assert [row.id for row in plan.actions.updates] == ["a2", "a3"]
    assert [row.key for row in plan.actions.inserts] == ["new"]
    assert plan.actions.deletes == ("a1",)
    assert [row.name for row in plan.symptoms.inserts] == ["Crackles"]
    assert plan.history.updates == stored.history
    assert plan.history.inserts == plan.history.deletes == ()


# Everything removed from a list is deleted
def test_plan_empty_list_deletes_all():
    stored = ready_case()
    plan = plan_save(stored, replace(stored, vitals=()), has_attempts=False)
    assert plan.vitals.deletes == ("v1",)


# Ids this case doesn't own, or sent twice, are refused
@pytest.mark.parametrize(
    "history",
    [
        (HistoryRow("A", "x", id="other-case-row"),),
        (HistoryRow("A", "x", id="h1"), HistoryRow("B", "y", id="h1")),
    ],
    ids=["foreign", "twice"],
)
def test_plan_unknown_rows(history):
    stored = ready_case()
    with raises_domain("UNKNOWN_ROW"):
        plan_save(stored, replace(stored, history=history), False)


# A played case still takes text edits and new rows
def test_played_case_text_edits():
    stored = ready_case()
    incoming = replace(
        stored,
        title="The cough (revised)",
        history=(replace(stored.history[0], body="Worse at night"),),
        actions=(
            replace(stored.actions[0], result_body="Sodium 128"),
            *stored.actions[1:],
            investigation("CXR", key="new"),
        ),
        symptoms=(
            replace(stored.symptoms[0], name="Persistent dry cough"),
            stored.symptoms[1],
        ),
    )
    plan = plan_save(stored, incoming, has_attempts=True)
    assert [row.key for row in plan.actions.inserts] == ["new"]


# ...but nothing that changes how a past attempt played or scored
@pytest.mark.parametrize(
    ("change", "fields"),
    [
        ({"correct_category_id": "cat-other"}, ["correctCategoryId"]),
        ({"starting_moves": 12}, ["startingMoves"]),
        ({"hint_limit": 2}, ["hintLimit"]),
        ({"difficulty": "hard"}, ["difficulty"]),
        ({"vitals": ()}, ["vitals"]),
        ({"actions": "drop-first"}, ["actions"]),
        ({"actions": "cost"}, ["actions[0].cost"]),
        ({"actions": "kind"}, ["actions[2].kind", "actions[2].cost"]),
        ({"symptoms": "reveal"}, ["symptoms[1].revealedBy"]),
        ({"symptoms": "key"}, ["symptoms[0].isKeySymptom"]),
    ],
    ids=[
        "answer",
        "moves",
        "hints",
        "difficulty",
        "delete-vital",
        "delete-action",
        "cost",
        "kind",
        "reveal",
        "key-symptom",
    ],
)
def test_played_case_locks(change, fields):
    stored = ready_case()
    actions, symptoms = stored.actions, stored.symptoms
    edits = {
        "drop-first": {"actions": actions[1:]},
        "cost": {"actions": (replace(actions[0], cost=2), *actions[1:])},
        "kind": {
            "actions": (
                *actions[:2],
                replace(actions[2], kind="investigation", cost=1),
            )
        },
        "reveal": {
            "symptoms": (symptoms[0], replace(symptoms[1], revealed_by="a1"))
        },
        "key": {
            "symptoms": (
                replace(symptoms[0], is_key_symptom=False),
                symptoms[1],
            )
        },
    }
    # String markers name an edit to a row; anything else is literal
    value = next(iter(change.values()))
    overrides = edits.get(value, change)
    with raises_domain("CASE_HAS_ATTEMPTS") as caught:
        plan_save(stored, replace(stored, **overrides), has_attempts=True)
    assert problem_fields(caught.value) == fields


# New symptoms on a played case need a new action to reveal them
@pytest.mark.parametrize(
    ("revealed_by", "refused"),
    [(None, True), ("a2", True), ("new-cxr", False)],
    ids=["from-start", "old-action", "new-action"],
)
def test_played_case_new_symptoms(revealed_by, refused):
    stored = ready_case()
    incoming = replace(
        stored,
        actions=(*stored.actions, investigation("CXR", key="new-cxr")),
        symptoms=(
            *stored.symptoms,
            SymptomRow("Crackles", revealed_by=revealed_by),
        ),
    )
    if not refused:
        plan_save(stored, incoming, has_attempts=True)
        return
    with raises_domain("CASE_HAS_ATTEMPTS") as caught:
        plan_save(stored, incoming, has_attempts=True)
    assert problem_fields(caught.value) == ["symptoms[2].revealedBy"]


# The same edits are fine before anyone has played
def test_unplayed_case_unlocked():
    stored = ready_case()
    incoming = replace(stored, correct_category_id="cat-other", vitals=())
    plan = plan_save(stored, incoming, has_attempts=False)
    assert plan.vitals.deletes == ("v1",)
