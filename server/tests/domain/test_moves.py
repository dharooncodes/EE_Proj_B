# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for spending moves, ARIA questions and
#              which symptoms a player has unlocked.

from dataclasses import replace

import pytest

from app.domain.models import Action, Session, Symptom
from app.domain.moves import ask_question, revealed_symptoms, spend_move
from tests.domain.helpers import raises_domain

CASE_ID = "case-1"

# A fresh first attempt on a medium case
SESSION = Session(
    case_id=CASE_ID,
    status="in_progress",
    moves_remaining=10,
    starting_points=1000,
    points_remaining=1000,
)
ECG = Action(id="ecg", case_id=CASE_ID, kind="investigation", cost=1)
HINT = Action(id="nadia", case_id=CASE_ID, kind="consult", cost=0)


# spend_move with the usual one-hint limit
def spend(session, action, hint_limit=1):
    return spend_move(session, action, hint_limit=hint_limit)


# --- spend_move: investigations ---


# Moves and 5% of the pool are charged; the action is recorded
def test_investigation_charges_moves_and_points():
    after = spend(SESSION, replace(ECG, cost=2))
    assert after.moves_remaining == 8
    assert after.points_remaining == 950
    assert after.taken_action_ids == ("ecg",)
    assert after.status == "in_progress"


# The 5% is of the attempt's starting pool, not of what is left
def test_investigation_prices_from_starting_pool():
    session = replace(SESSION, starting_points=750, points_remaining=300)
    assert spend(session, ECG).points_remaining == 262  # 300 - 38


# The given session is left untouched
def test_spend_move_does_not_change_input():
    spend(SESSION, ECG)
    assert SESSION.moves_remaining == 10
    assert SESSION.taken_action_ids == ()


# The very last move can be spent
def test_can_spend_last_move():
    session = replace(SESSION, moves_remaining=2)
    assert spend(session, replace(ECG, cost=2)).moves_remaining == 0


# Not enough moves for the action's cost
def test_rejects_action_costing_too_much():
    with raises_domain("NOT_ENOUGH_MOVES"):
        spend(replace(SESSION, moves_remaining=1), replace(ECG, cost=2))


# Each action can be taken once per attempt
def test_rejects_action_already_taken():
    with raises_domain("ALREADY_TAKEN"):
        spend(replace(SESSION, taken_action_ids=("ecg",)), ECG)


# An action from another case is refused
def test_rejects_other_cases_action():
    with raises_domain("WRONG_CASE"):
        spend(SESSION, replace(ECG, case_id="other"))


# Nothing can be spent once the attempt has ended
@pytest.mark.parametrize("status", ["submitted", "failed"])
def test_rejects_move_on_ended_attempt(status):
    with raises_domain("SESSION_LOCKED"):
        spend(replace(SESSION, status=status), ECG)


# Only investigations and consults exist
def test_rejects_unknown_action_kind():
    with raises_domain("INVALID_ACTION_KIND"):
        spend(SESSION, replace(ECG, kind="magic"))


# Emptying the pool fails the attempt
def test_attempt_fails_when_pool_hits_zero():
    after = spend(replace(SESSION, points_remaining=50), ECG)
    assert after.points_remaining == 0
    assert after.status == "failed"


# The pool never goes negative
def test_pool_never_below_zero():
    after = spend(replace(SESSION, points_remaining=10), ECG)
    assert after.points_remaining == 0
    assert after.status == "failed"


# --- spend_move: hints ---


# A hint costs no moves or points
def test_hint_is_free():
    after = spend(SESSION, HINT)
    assert after.moves_remaining == 10
    assert after.points_remaining == 1000
    assert after.hints_used == 1
    assert after.taken_action_ids == ("nadia",)


# A hint works even with no moves left
def test_hint_with_no_moves_left():
    assert spend(replace(SESSION, moves_remaining=0), HINT).hints_used == 1


# The case's hint limit is enforced
def test_hint_limit_enforced():
    with raises_domain("NO_HINTS_LEFT"):
        spend(replace(SESSION, hints_used=1), HINT)


# A case may allow two hints
def test_second_hint_when_case_allows_two():
    second = replace(HINT, id="nadia-2")
    after = spend(replace(SESSION, hints_used=1), second, hint_limit=2)
    assert after.hints_used == 2


# --- ask_question (ARIA) ---


# A question costs 2 moves and 15% of the pool
def test_question_charges_moves_and_points():
    after = ask_question(SESSION)
    assert (after.moves_remaining, after.points_remaining) == (8, 850)
    assert after.status == "in_progress"


# Questions can be repeated
def test_questions_are_repeatable():
    after = ask_question(ask_question(SESSION))
    assert (after.moves_remaining, after.points_remaining) == (6, 700)


# A question needs 2 moves
def test_question_needs_two_moves():
    with raises_domain("NOT_ENOUGH_MOVES"):
        ask_question(replace(SESSION, moves_remaining=1))


# No questions after the attempt ends
def test_question_on_ended_attempt():
    with raises_domain("SESSION_LOCKED"):
        ask_question(replace(SESSION, status="submitted"))


# A question can empty the pool and fail the attempt
def test_question_can_fail_attempt():
    after = ask_question(replace(SESSION, points_remaining=100))
    assert after.points_remaining == 0
    assert after.status == "failed"


# --- revealed_symptoms ---

SYMPTOMS = [
    Symptom("Dry cough", None),
    Symptom("Bradycardia", "ecg"),
    Symptom("Raised potassium", "bloods"),
]


# Before any action only the starting symptoms show
def test_only_starting_symptoms_before_actions():
    names = [s.name for s in revealed_symptoms(SYMPTOMS, [])]
    assert names == ["Dry cough"]


# Taken actions unlock their symptoms
def test_actions_unlock_symptoms():
    names = [s.name for s in revealed_symptoms(SYMPTOMS, ["ecg"])]
    assert names == ["Dry cough", "Bradycardia"]
