# Author:      Wajid Ali Saleem Chaudhry
# Description: Rules for an authored case document — what a draft must
#              hold to be saved, what a case needs before review, and
#              how one save maps onto inserts, updates and deletes.

from collections.abc import Sequence
from types import MappingProxyType

from app.domain.errors import CaseProblemsError, DomainError, Problem
from app.domain.models import (
    ActionRow,
    CaseDocument,
    ListPlan,
    SavePlan,
)

# Moves a case may start with; the seed cases use 10
MIN_STARTING_MOVES = 1
MAX_STARTING_MOVES = 30
MAX_PATIENT_AGE = 130  # matches the cases table check

# Moves each kind of action may cost (consults are the free hints)
COST_BY_KIND = MappingProxyType(
    {"investigation": range(1, 3), "consult": range(0, 1)}
)

MIN_INVESTIGATIONS = 2  # a case needs a choice of what to spend on

# Case fields that change how an attempt played or scored. Once anyone
# has played the case they are frozen (with every delete), so past
# scores, history and reveals stay true.
LOCKED_CASE_FIELDS = MappingProxyType(
    {
        "correct_category_id": "correctCategoryId",
        "starting_moves": "startingMoves",
        "hint_limit": "hintLimit",
        "difficulty": "difficulty",
    }
)
LOCKED_ACTION_FIELDS = MappingProxyType({"kind": "kind", "cost": "cost"})
LOCKED_SYMPTOM_FIELDS = MappingProxyType(
    {"revealed_by": "revealedBy", "is_key_symptom": "isKeySymptom"}
)

# The child lists of a document, in save order: symptoms last, since
# they may point at an action inserted by the same save
LISTS = ("history", "vitals", "timeline", "actions", "symptoms")

# --- Helpers ---


# True for None, "" or only whitespace
def _blank(text: str | None) -> bool:
    return text is None or not text.strip()


# How rows refer to each other: a stored row by id, a new one by key
def ref(row) -> str | None:
    return str(row.id) if row.id is not None else row.key


# "Add at least 2 investigations" with the right plural
def _at_least(count: int, noun: str) -> str:
    return f"Add at least {count} {noun}{'' if count == 1 else 's'}"


# --- Saving a draft ---


# Problems with the case's own fields that the database would refuse
def _case_field_problems(doc: CaseDocument) -> list[Problem]:
    problems = []
    if _blank(doc.title):
        problems.append(Problem("title", "Give the case a title"))
    if _blank(doc.patient_name):
        problems.append(Problem("patientName", "Name the patient"))
    if _blank(doc.patient_sex):
        problems.append(Problem("patientSex", "Give the patient's sex"))
    if not 0 <= doc.patient_age <= MAX_PATIENT_AGE:
        problems.append(
            Problem("patientAge", f"Age must be 0-{MAX_PATIENT_AGE}")
        )
    if not MIN_STARTING_MOVES <= doc.starting_moves <= MAX_STARTING_MOVES:
        problems.append(
            Problem(
                "startingMoves",
                f"Moves must be {MIN_STARTING_MOVES}-{MAX_STARTING_MOVES}",
            )
        )
    if doc.hint_limit not in (1, 2):
        problems.append(Problem("hintLimit", "Allow 1 or 2 free hints"))
    return problems


# Blank or repeated names in one list ("labels must be unique")
def _name_problems(
    rows: Sequence, list_name: str, attr: str, field: str, what: str
) -> list[Problem]:
    problems = []
    seen = set()
    for index, row in enumerate(rows):
        name = getattr(row, attr)
        path = f"{list_name}[{index}].{field}"
        if _blank(name):
            problems.append(Problem(path, f"Give the {what} a {field}"))
            continue
        folded = name.strip().casefold()
        if folded in seen:
            problems.append(Problem(path, f"Another {what} has this {field}"))
        seen.add(folded)
    return problems


# Two rows of one list claiming the same reference
def _ref_problems(rows: Sequence, list_name: str) -> list[Problem]:
    problems = []
    seen = set()
    for index, row in enumerate(rows):
        row_ref = ref(row)
        if row_ref is None:
            continue
        if row_ref in seen:
            problems.append(
                Problem(f"{list_name}[{index}]", "Duplicate row reference")
            )
        seen.add(row_ref)
    return problems


# Investigations cost 1-2 moves, consults are free
def _cost_problems(actions: Sequence[ActionRow]) -> list[Problem]:
    problems = []
    for index, action in enumerate(actions):
        allowed = COST_BY_KIND.get(action.kind)
        if allowed is None:
            problems.append(
                Problem(f"actions[{index}].kind", "Unknown kind of action")
            )
        elif action.cost not in allowed:
            message = (
                "An investigation costs 1 or 2 moves"
                if action.kind == "investigation"
                else "A consult is free (0 moves)"
            )
            problems.append(Problem(f"actions[{index}].cost", message))
    return problems


# Every problem that stops this document being saved as a draft
def draft_problems(doc: CaseDocument) -> list[Problem]:
    problems = _case_field_problems(doc)
    for index, event in enumerate(doc.timeline):
        if event.story_day < 1:
            problems.append(
                Problem(f"timeline[{index}].storyDay", "Day 1 is admission")
            )
    problems += _name_problems(
        doc.actions, "actions", "label", "label", "action"
    )
    problems += _cost_problems(doc.actions)
    problems += _name_problems(
        doc.symptoms, "symptoms", "name", "name", "symptom"
    )
    for list_name in LISTS:
        problems += _ref_problems(getattr(doc, list_name), list_name)
    action_refs = {ref(action) for action in doc.actions} - {None}
    for index, symptom in enumerate(doc.symptoms):
        if symptom.revealed_by not in (None, *action_refs):
            problems.append(
                Problem(
                    f"symptoms[{index}].revealedBy",
                    "Pick an action from this case",
                )
            )
    return problems


# Raise INVALID_CASE listing every problem, unless the draft can be
# saved; incomplete content is fine in a draft
def check_draft(doc: CaseDocument) -> None:
    problems = draft_problems(doc)
    if problems:
        raise CaseProblemsError("INVALID_CASE", problems)


# --- Ready for review ---


# Blank required text in each row of one list
def _blank_text_problems(
    rows: Sequence, list_name: str, fields: dict[str, str]
) -> list[Problem]:
    return [
        Problem(f"{list_name}[{index}].{field}", "Fill this in")
        for index, row in enumerate(rows)
        for attr, field in fields.items()
        if _blank(getattr(row, attr))
    ]


# Lists that must not be empty, and the message when one is
def _missing_content(doc: CaseDocument) -> list[Problem]:
    problems = []
    if not doc.history:
        problems.append(Problem("history", _at_least(1, "history section")))
    if not doc.vitals:
        problems.append(Problem("vitals", _at_least(1, "vital sign")))
    if not doc.timeline:
        problems.append(Problem("timeline", _at_least(1, "timeline event")))
    kinds = [action.kind for action in doc.actions]
    if kinds.count("investigation") < MIN_INVESTIGATIONS:
        problems.append(
            Problem("actions", _at_least(MIN_INVESTIGATIONS, "investigation"))
        )
    if kinds.count("consult") < doc.hint_limit:
        problems.append(
            Problem(
                "actions",
                _at_least(doc.hint_limit, "consult") + " — one per free hint",
            )
        )
    if not any(symptom.is_key_symptom for symptom in doc.symptoms):
        problems.append(Problem("symptoms", "Mark at least 1 key symptom"))
    if doc.correct_category_id is None:
        problems.append(
            Problem("correctCategoryId", "Choose the correct answer")
        )
    return problems


# Every problem that stops this case going to review or being
# published (draft problems included)
def ready_problems(doc: CaseDocument) -> list[Problem]:
    problems = draft_problems(doc)
    if _blank(doc.summary):
        problems.append(Problem("summary", "Write the case summary"))
    problems += _missing_content(doc)
    problems += _blank_text_problems(
        doc.history, "history", {"section": "section", "body": "body"}
    )
    problems += _blank_text_problems(
        doc.vitals, "vitals", {"label": "label", "value": "value"}
    )
    problems += _blank_text_problems(doc.timeline, "timeline", {"body": "body"})
    problems += _blank_text_problems(
        doc.actions,
        "actions",
        {"result_title": "resultTitle", "result_body": "resultBody"},
    )
    return problems


# Raise CASE_NOT_READY listing every gap, unless the case is complete
def check_ready(doc: CaseDocument) -> None:
    problems = ready_problems(doc)
    if problems:
        raise CaseProblemsError("CASE_NOT_READY", problems)


# --- Planning a save ---


# Split one incoming list into inserts and updates against the stored
# one; stored rows missing from it are deleted. An id the case does
# not own (or one sent twice) is refused, so rows of another case can
# never be reached by guessing ids.
def _plan_list(stored: Sequence, incoming: Sequence) -> ListPlan:
    stored_ids = [str(row.id) for row in stored]
    inserts, updates, kept = [], [], set()
    for row in incoming:
        if row.id is None:
            inserts.append(row)
            continue
        row_id = str(row.id)
        if row_id not in stored_ids or row_id in kept:
            raise DomainError("UNKNOWN_ROW", "Row does not belong to case")
        kept.add(row_id)
        updates.append(row)
    deletes = tuple(row.id for row in stored if str(row.id) not in kept)
    return ListPlan(tuple(inserts), tuple(updates), deletes)


# Changed frozen fields between stored and incoming rows of one list
def _locked_row_problems(
    stored: Sequence, incoming: Sequence, list_name: str, fields
) -> list[Problem]:
    by_id = {str(row.id): row for row in stored}
    problems = []
    for index, row in enumerate(incoming):
        before = by_id.get(str(row.id)) if row.id is not None else None
        if before is None:
            continue
        for attr, field in fields.items():
            if getattr(row, attr) != getattr(before, attr):
                problems.append(
                    Problem(f"{list_name}[{index}].{field}", "Locked: played")
                )
    return problems


# Everything a save of a played case may not change
def _locked_problems(
    stored: CaseDocument, incoming: CaseDocument, plan: SavePlan
) -> list[Problem]:
    problems = [
        Problem(field, "Locked: players have attempted this case")
        for attr, field in LOCKED_CASE_FIELDS.items()
        if getattr(incoming, attr) != getattr(stored, attr)
    ]
    problems += [
        Problem(list_name, "Rows can't be removed once played")
        for list_name in LISTS
        if getattr(plan, list_name).deletes
    ]
    problems += _locked_row_problems(
        stored.actions, incoming.actions, "actions", LOCKED_ACTION_FIELDS
    )
    problems += _locked_row_problems(
        stored.symptoms, incoming.symptoms, "symptoms", LOCKED_SYMPTOM_FIELDS
    )
    # A new symptom known from the start, or revealed by an action
    # someone may already have taken, would change what past attempts
    # saw; it must come with a new action of its own
    stored_actions = {str(action.id) for action in stored.actions}
    problems += [
        Problem(
            f"symptoms[{index}].revealedBy",
            "Once played, a new symptom needs a new action to reveal it",
        )
        for index, symptom in enumerate(incoming.symptoms)
        if symptom.id is None
        and (
            symptom.revealed_by is None or symptom.revealed_by in stored_actions
        )
    ]
    return problems


# How saving incoming over stored changes each child list. A case that
# has been played accepts only text edits and new rows: anything that
# would change a past attempt raises CASE_HAS_ATTEMPTS with the fields.
def plan_save(
    stored: CaseDocument, incoming: CaseDocument, has_attempts: bool
) -> SavePlan:
    plan = SavePlan(
        **{
            list_name: _plan_list(
                getattr(stored, list_name), getattr(incoming, list_name)
            )
            for list_name in LISTS
        }
    )
    if has_attempts:
        problems = _locked_problems(stored, incoming, plan)
        if problems:
            raise CaseProblemsError("CASE_HAS_ATTEMPTS", problems)
    return plan
