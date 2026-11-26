# Author:      Wajid Ali Saleem Chaudhry
# Description: Unit tests for retries (75% then 50% of the pool),
#              revealing the solution and practice replays.

from app.domain.attempts import (
    case_finished,
    next_attempt,
    next_practice,
    reveal_solution,
)
from app.domain.models import AttemptRecord, NewAttempt
from tests.domain.helpers import raises_domain

CASE = {"difficulty": "medium", "starting_moves": 10}


# One ended (or running) attempt as the API would load it
def attempt(n, **overrides):
    fields = {
        "attempt": n,
        "status": "submitted",
        "is_correct": False,
        "confidence": "reasonably_confident",
        "revealed": False,
    } | overrides
    return AttemptRecord(**fields)


# An attempt whose pool ran out before a diagnosis
def failed(n):
    return AttemptRecord(attempt=n, status="failed")


# --- next_attempt ---


# Attempt 1 gets the full pool and the case's moves
def test_first_attempt_gets_full_pool():
    assert next_attempt([], **CASE) == NewAttempt(
        attempt=1,
        moves_remaining=10,
        starting_points=1000,
        points_remaining=1000,
    )


# A miss allows a retry at 75%, moves reset
def test_retry_at_75_percent():
    assert next_attempt([attempt(1)], **CASE) == NewAttempt(
        attempt=2,
        moves_remaining=10,
        starting_points=750,
        points_remaining=750,
    )


# Two misses: the last retry is at 50%
def test_retry_at_50_percent():
    after_two = next_attempt([attempt(1), attempt(2)], **CASE)
    assert after_two.starting_points == 500


# A failed attempt counts like a wrong answer
def test_failed_attempt_allows_retry():
    assert next_attempt([failed(1)], **CASE).attempt == 2


# Order of the list does not matter
def test_uses_latest_attempt_in_any_order():
    assert next_attempt([attempt(2), attempt(1)], **CASE).attempt == 3


# A confident miss skips a retry
def test_certain_miss_burns_a_retry():
    certain = attempt(1, confidence="certain")
    assert next_attempt([certain], **CASE).attempt == 3


# A confident miss on attempt 2 leaves nothing
def test_certain_miss_on_attempt_two_ends_case():
    with raises_domain("NO_ATTEMPTS_LEFT"):
        next_attempt([attempt(1), attempt(2, confidence="certain")], **CASE)


# There is no fourth attempt
def test_no_fourth_attempt():
    with raises_domain("NO_ATTEMPTS_LEFT"):
        next_attempt([attempt(1), attempt(2), attempt(3)], **CASE)


# An open attempt must be resumed, not replaced
def test_refuses_while_in_progress():
    with raises_domain("ATTEMPT_IN_PROGRESS"):
        next_attempt([attempt(1, status="in_progress")], **CASE)


# A solved case is finished
def test_refuses_once_solved():
    with raises_domain("CASE_SOLVED"):
        next_attempt([attempt(1, is_correct=True)], **CASE)


# A revealed case is finished
def test_refuses_once_revealed():
    with raises_domain("SOLUTION_REVEALED"):
        next_attempt([attempt(1, revealed=True)], **CASE)


# --- reveal_solution ---


# The latest ended attempt is the one marked revealed
def test_reveal_marks_latest_attempt():
    assert reveal_solution([attempt(1), failed(2)]) == 2


# Revealing is allowed once every attempt is used
def test_reveal_after_all_attempts():
    assert reveal_solution([attempt(1), attempt(2), attempt(3)]) == 3


# There must be an attempt to reveal from
def test_reveal_needs_an_attempt():
    with raises_domain("NOT_ATTEMPTED"):
        reveal_solution([])


# Not while an attempt is being played
def test_reveal_refused_while_in_progress():
    with raises_domain("ATTEMPT_IN_PROGRESS"):
        reveal_solution([attempt(1), attempt(2, status="in_progress")])


# Not after solving
def test_reveal_refused_once_solved():
    with raises_domain("CASE_SOLVED"):
        reveal_solution([attempt(1, is_correct=True)])


# Not twice
def test_reveal_refused_twice():
    with raises_domain("SOLUTION_REVEALED"):
        reveal_solution([attempt(1, revealed=True)])


# --- Practice replays ---


# Solved, revealed or out of attempts all finish the case
def test_case_finished_cases():
    assert case_finished([attempt(1, is_correct=True)], **CASE)
    assert case_finished([attempt(1, revealed=True)], **CASE)
    assert case_finished([attempt(1), attempt(2), attempt(3)], **CASE)
    # A confident miss on attempt 2 skips 3, so 2 misses can be the end
    sure_miss = attempt(2, confidence="certain")
    assert case_finished([attempt(1), sure_miss], **CASE)


# Unplayed, running, or with a retry left: not finished
def test_case_not_finished():
    assert not case_finished([], **CASE)
    assert not case_finished([attempt(1)], **CASE)
    assert not case_finished([attempt(1, status="in_progress")], **CASE)


# A practice run gets the full pool and the next practice number
def test_next_practice():
    solved = [attempt(1, is_correct=True)]
    assert next_practice(solved, 0, **CASE) == NewAttempt(
        attempt=1,
        moves_remaining=10,
        starting_points=1000,
        points_remaining=1000,
    )
    assert next_practice(solved, 2, **CASE).attempt == 3


# No practice before the case is finished
def test_no_practice_before_finished():
    with raises_domain("CASE_NOT_FINISHED"):
        next_practice([attempt(1)], 0, **CASE)
