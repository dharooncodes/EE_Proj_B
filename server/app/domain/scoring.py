# Author:      Wajid Ali Saleem Chaudhry
# Description: Points pool and submission scoring — the server alone
#              decides a score (S10); nothing here trusts the browser.

from app.domain.errors import DomainError
from app.domain.models import Session
from app.domain.rules import (
    ATTEMPT_PERCENT,
    CONFIDENCE_PERCENT,
    DIFFICULTY_POINTS,
    MOVE_BONUS_PERCENT,
)


# Whole-number share of points, halves rounded up. Integer maths on
# purpose: Python's round() sends halves to the nearest even number.
def percent_of(points: int, percent: int) -> int:
    return (points * percent + 50) // 100


# Pool an attempt starts with: the case's points scaled for retries
def starting_points(difficulty: str, attempt: int) -> int:
    if difficulty not in DIFFICULTY_POINTS:
        raise DomainError("INVALID_DIFFICULTY", "Unknown case difficulty")
    if attempt not in ATTEMPT_PERCENT:
        raise DomainError("INVALID_ATTEMPT", "Unknown attempt number")
    return percent_of(DIFFICULTY_POINTS[difficulty], ATTEMPT_PERCENT[attempt])


# Raise unless the attempt is still being played
def assert_in_progress(session: Session) -> None:
    if session.status != "in_progress":
        raise DomainError("SESSION_LOCKED", "This attempt has ended")


# Score for a diagnosis: 0 if wrong, else pool + move bonus, scaled
def score_submission(
    session: Session, *, is_correct: bool, confidence: str
) -> int:
    assert_in_progress(session)
    if confidence not in CONFIDENCE_PERCENT:
        raise DomainError("INVALID_CONFIDENCE", "Unknown confidence level")
    if not is_correct:
        return 0

    per_move = percent_of(session.starting_points, MOVE_BONUS_PERCENT)
    earned = session.points_remaining + session.moves_remaining * per_move
    return percent_of(earned, CONFIDENCE_PERCENT[confidence])
