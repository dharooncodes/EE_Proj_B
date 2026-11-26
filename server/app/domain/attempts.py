# Author:      Wajid Ali Saleem Chaudhry
# Description: Attempts at a case — when a retry is allowed, what it
#              starts with, when the solution may be revealed, and
#              when a finished case may be replayed for practice.

from collections.abc import Sequence

from app.domain.errors import DomainError
from app.domain.models import AttemptRecord, NewAttempt
from app.domain.rules import MAX_ATTEMPTS
from app.domain.scoring import starting_points


# Raise if the player's history on this case rules out a new outcome
def _assert_case_open(attempts: Sequence[AttemptRecord]) -> None:
    if any(a.status == "in_progress" for a in attempts):
        raise DomainError("ATTEMPT_IN_PROGRESS", "Resume the open attempt")
    if any(a.is_correct is True for a in attempts):
        raise DomainError("CASE_SOLVED", "This case is already solved")
    if any(a.revealed for a in attempts):
        raise DomainError("SOLUTION_REVEALED", "The solution was revealed")


# The highest-numbered attempt, or None when there are none
def _latest(attempts: Sequence[AttemptRecord]) -> AttemptRecord | None:
    return max(attempts, key=lambda a: a.attempt, default=None)


# A confident wrong answer costs an extra retry (risk for "certain")
def _burns_retry(attempt: AttemptRecord) -> bool:
    return attempt.is_correct is False and attempt.confidence == "certain"


# Number, moves and pool for the player's next attempt at a case
def next_attempt(
    attempts: Sequence[AttemptRecord], *, difficulty: str, starting_moves: int
) -> NewAttempt:
    _assert_case_open(attempts)
    last = _latest(attempts)
    if last is None:
        number = 1
    else:
        number = last.attempt + (2 if _burns_retry(last) else 1)
    if number > MAX_ATTEMPTS:
        raise DomainError("NO_ATTEMPTS_LEFT", "No attempts left")
    points = starting_points(difficulty, number)
    return NewAttempt(
        attempt=number,
        moves_remaining=starting_moves,
        starting_points=points,
        points_remaining=points,
    )


# Attempt number to mark as revealed; ends the case for this player
def reveal_solution(attempts: Sequence[AttemptRecord]) -> int:
    last = _latest(attempts)
    if last is None:
        raise DomainError("NOT_ATTEMPTED", "Play the case first")
    _assert_case_open(attempts)
    return last.attempt


# True once the case is over for this player: solved, revealed, or
# out of scored attempts (and none still running)
def case_finished(
    attempts: Sequence[AttemptRecord], *, difficulty: str, starting_moves: int
) -> bool:
    if not attempts or any(a.status == "in_progress" for a in attempts):
        return False
    if any(a.is_correct is True or a.revealed for a in attempts):
        return True
    try:
        next_attempt(
            attempts, difficulty=difficulty, starting_moves=starting_moves
        )
    except DomainError:
        return True  # no attempts left
    return False


# Number, moves and pool for a practice run at a finished case. The
# pool is the full first-attempt one so play feels the same; the
# submission always scores 0. practice_runs = runs started so far.
def next_practice(
    attempts: Sequence[AttemptRecord],
    practice_runs: int,
    *,
    difficulty: str,
    starting_moves: int,
) -> NewAttempt:
    if not case_finished(
        attempts, difficulty=difficulty, starting_moves=starting_moves
    ):
        raise DomainError(
            "CASE_NOT_FINISHED", "Finish the case before replaying it"
        )
    points = starting_points(difficulty, 1)
    return NewAttempt(
        attempt=practice_runs + 1,
        moves_remaining=starting_moves,
        starting_points=points,
        points_remaining=points,
    )
