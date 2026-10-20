# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for the points pool and submission scoring.

from dataclasses import replace

import pytest

from app.domain.models import Session
from app.domain.scoring import percent_of, score_submission, starting_points
from tests.domain.helpers import raises_domain

# A medium case on its first attempt, after 6 moves and 300 points spent
SESSION = Session(
    case_id="case-1",
    status="in_progress",
    starting_points=1000,
    points_remaining=700,
    moves_remaining=4,
)

# --- percent_of ---


# A plain share of the pool is exact
def test_percent_of_returns_whole_number_share():
    assert percent_of(1000, 5) == 50


# Halves round up, as in the original rules (not to the even number)
def test_percent_of_rounds_half_up():
    assert percent_of(375, 5) == 19  # 18.75
    assert percent_of(375, 2) == 8  # 7.5
    assert percent_of(750, 5) == 38  # 37.5 — round() would give 38
    assert percent_of(250, 5) == 13  # 12.5 — round() would give 12


# --- starting_points ---


# Each difficulty has its own first-attempt pool
@pytest.mark.parametrize(
    ("difficulty", "points"),
    [("easy", 500), ("medium", 1000), ("hard", 1500)],
)
def test_starting_points_by_difficulty(difficulty, points):
    assert starting_points(difficulty, 1) == points


# Retries start with 75% then 50% of the pool
@pytest.mark.parametrize(("attempt", "points"), [(2, 750), (3, 500)])
def test_starting_points_shrink_on_retries(attempt, points):
    assert starting_points("medium", attempt) == points


# An unknown difficulty is refused
def test_starting_points_rejects_unknown_difficulty():
    with raises_domain("INVALID_DIFFICULTY"):
        starting_points("impossible", 1)


# Only attempts 1-3 exist
@pytest.mark.parametrize("attempt", [0, 4, 1.5])
def test_starting_points_rejects_bad_attempt(attempt):
    with raises_domain("INVALID_ATTEMPT"):
        starting_points("medium", attempt)


# --- score_submission ---


# A wrong answer earns nothing at any confidence
@pytest.mark.parametrize(
    "confidence", ["unsure", "reasonably_confident", "certain"]
)
def test_wrong_answer_scores_zero(confidence):
    assert (
        score_submission(SESSION, is_correct=False, confidence=confidence) == 0
    )


# Correct = remaining pool + 2% of the pool per move left
def test_correct_answer_pays_pool_plus_move_bonus():
    score = score_submission(
        SESSION, is_correct=True, confidence="reasonably_confident"
    )
    assert score == 780  # 700 + 4 moves x 20


# Confidence scales a correct answer
@pytest.mark.parametrize(
    ("confidence", "score"), [("unsure", 624), ("certain", 936)]
)
def test_confidence_scales_correct_answer(confidence, score):
    assert (
        score_submission(SESSION, is_correct=True, confidence=confidence)
        == score
    )


# No moves left means no bonus
def test_no_move_bonus_without_moves():
    session = replace(SESSION, moves_remaining=0)
    score = score_submission(
        session, is_correct=True, confidence="reasonably_confident"
    )
    assert score == 700


# The bonus is 2% of the attempt's own (retry) pool
def test_move_bonus_uses_attempts_own_pool():
    retry = replace(SESSION, starting_points=750, points_remaining=600)
    score = score_submission(
        retry, is_correct=True, confidence="reasonably_confident"
    )
    assert score == 660  # 600 + 4 x 15


# An unknown confidence is refused even when the answer is wrong
def test_rejects_unknown_confidence():
    with raises_domain("INVALID_CONFIDENCE"):
        score_submission(SESSION, is_correct=False, confidence="very")


# An ended attempt cannot be scored again
@pytest.mark.parametrize("status", ["submitted", "failed"])
def test_refuses_ended_attempt(status):
    with raises_domain("SESSION_LOCKED"):
        score_submission(
            replace(SESSION, status=status),
            is_correct=True,
            confidence="certain",
        )
