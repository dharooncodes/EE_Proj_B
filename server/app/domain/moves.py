# Author:      Wajid Ali Saleem Chaudhry
# Description: Spending moves — investigations, free hints and ARIA
#              questions — plus which symptoms the player has unlocked.
#              Every function returns a new Session; inputs never change.

from collections.abc import Iterable
from dataclasses import replace

from app.domain.errors import DomainError
from app.domain.models import Action, Id, Session, Symptom
from app.domain.rules import (
    INVESTIGATION_POINTS_PERCENT,
    QUESTION_MOVE_COST,
    QUESTION_POINTS_PERCENT,
)
from app.domain.scoring import assert_in_progress, percent_of


# Take moves and pool points; an empty pool fails the attempt
def _charge(session: Session, moves: int, points_percent: int) -> Session:
    if moves > session.moves_remaining:
        raise DomainError("NOT_ENOUGH_MOVES", "Not enough moves left")
    cost = percent_of(session.starting_points, points_percent)
    points_remaining = max(0, session.points_remaining - cost)
    return replace(
        session,
        moves_remaining=session.moves_remaining - moves,
        points_remaining=points_remaining,
        status="failed" if points_remaining == 0 else session.status,
    )


# Spend an investigation or a hint (consult) from this session's case
def spend_move(session: Session, action: Action, *, hint_limit: int) -> Session:
    assert_in_progress(session)
    if action.case_id != session.case_id:
        raise DomainError("WRONG_CASE", "Action belongs to another case")
    if action.id in session.taken_action_ids:
        raise DomainError("ALREADY_TAKEN", "Action already taken")
    taken = (*session.taken_action_ids, action.id)

    if action.kind == "consult":
        if session.hints_used >= hint_limit:
            raise DomainError("NO_HINTS_LEFT", "No hints left for this case")
        return replace(
            session, taken_action_ids=taken, hints_used=session.hints_used + 1
        )
    if action.kind == "investigation":
        charged = _charge(session, action.cost, INVESTIGATION_POINTS_PERCENT)
        return replace(charged, taken_action_ids=taken)
    raise DomainError("INVALID_ACTION_KIND", "Unknown action kind")


# Ask ARIA a yes/no question; repeatable, so nothing is marked taken
def ask_question(session: Session) -> Session:
    assert_in_progress(session)
    return _charge(session, QUESTION_MOVE_COST, QUESTION_POINTS_PERCENT)


# Symptoms known from the start plus those the taken actions unlocked
def revealed_symptoms(
    symptoms: Iterable[Symptom], taken_action_ids: Iterable[Id]
) -> list[Symptom]:
    taken = set(taken_action_ids)
    return [
        symptom
        for symptom in symptoms
        if symptom.revealed_by_action_id is None
        or symptom.revealed_by_action_id in taken
    ]
