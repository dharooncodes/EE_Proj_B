# Author:      Wajid Ali Saleem Chaudhry
# Description: Game flows for the Player API. Each one runs in a
#              single transaction on a locked row, asks the pure domain
#              rules what is allowed (S10), then writes the result.

from collections.abc import Callable
from dataclasses import replace
from uuid import UUID

from psycopg import Connection
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import cases as case_db
from app.db import sessions as session_db
from app.db.pool import transaction
from app.domain.attempts import (
    case_finished,
    next_attempt,
    next_practice,
    reveal_solution,
)
from app.domain.errors import DomainError
from app.domain.models import Action, Actor, AttemptRecord, Session
from app.domain.moves import ask_question, spend_move
from app.domain.scoring import score_submission

# Reply to every ARIA question until the assistant exists (FR-10 is
# out of scope beyond this stub — BUILD_PLAN §10)
ARIA_STUB_ANSWER = "ARIA is not available yet. Your question has been logged."
MAX_NOTES_PER_SESSION = 100  # bounds one session's stored notes (M17)

# --- Helpers ---


# True when fn() runs without a domain rule refusing it
def _permits(fn: Callable[[], object]) -> bool:
    try:
        fn()
    except DomainError:
        return False
    return True


# Attempt rows in the shape next_attempt / reveal_solution expect
def _attempt_records(rows: list[dict]) -> list[AttemptRecord]:
    return [
        AttemptRecord(
            attempt=row["attempt"],
            status=row["status"],
            is_correct=row["is_correct"],
            confidence=row["confidence"],
            revealed=row["revealed"],
        )
        for row in rows
    ]


# The caller's playable session locked for update, or a 404 (S6, S7)
def _lock_or_not_found(conn: Connection, session_id: UUID, user: Actor) -> dict:
    row = session_db.lock_own_session(
        conn, session_id, user.id, user.organization_id
    )
    if row is None:
        raise not_found("Session")
    return row


# What the player may do next with an attempt: retry the case, or
# reveal the answer (only from the latest scored attempt), or replay
# the case for practice (once it is finished, from any attempt)
def _next_steps(
    attempts: list[AttemptRecord], case_rules: dict, is_latest: bool
) -> dict:
    return {
        "can_retry": is_latest
        and _permits(lambda: next_attempt(attempts, **case_rules)),
        "can_reveal": is_latest and _permits(lambda: reveal_solution(attempts)),
        "can_practice": case_finished(attempts, **case_rules),
    }


# A locked session row as the domain's Session (without taken actions)
def _as_session(row: dict) -> Session:
    return Session(
        case_id=row["case_id"],
        status=row["status"],
        moves_remaining=row["moves_remaining"],
        starting_points=row["starting_points"],
        points_remaining=row["points_remaining"],
    )


# --- Reads ---


# Session as the player may see it: progress, unlocked results, what
# they can do next, and the answer only once the case is finished
# (S8). Routes also call it right after a write commits; if the case
# is hidden in that gap the reply is a 404 though the write was saved.
# Rare, and a reload shows the true state, so accepted.
def describe_session(
    pool: ConnectionPool, session_id: UUID, user: Actor
) -> dict:
    user_id = user.id
    with pool.connection() as conn:
        view = session_db.find_own_session_view(
            conn, session_id, user_id, user.organization_id
        )
        if view is None:
            raise not_found("Session")

        rows = session_db.list_attempts(conn, user_id, view["case_id"])
        attempts = _attempt_records(rows)
        is_latest = rows[-1]["id"] == view["id"]
        finished = any(a.is_correct is True or a.revealed for a in attempts)
        case_rules = {
            "difficulty": view["difficulty"],
            "starting_moves": view["starting_moves"],
        }
        return (
            view
            | _next_steps(attempts, case_rules, is_latest)
            | {
                # Never sent before the player solves or gives up (S8)
                "correct_category": session_db.find_correct_category(
                    conn, view["case_id"]
                )
                if finished
                else None,
            }
        )


# The player's attempts, newest first, each with its case title,
# outcome and whether it can still be retried or revealed
def list_sessions(pool: ConnectionPool, user: Actor) -> list[dict]:
    with pool.connection() as conn:
        rows = session_db.list_own_sessions(conn, user.id, user.organization_id)

    # Each case's scored attempts, oldest first, as the rules want them
    by_case: dict[UUID, list[dict]] = {}
    scored = (row for row in rows if not row["is_practice"])
    for row in sorted(scored, key=lambda r: r["attempt"]):
        by_case.setdefault(row["case_id"], []).append(row)

    # Only a case's latest scored attempt can be retried or revealed, so
    # the rules run once per case; whether it can be practised holds
    # for every row of the case (practice runs included)
    latest_steps = {}
    can_practice = {}
    for case_id, case_rows in by_case.items():
        latest = case_rows[-1]
        case_rules = {
            "difficulty": latest["difficulty"],
            "starting_moves": latest["starting_moves"],
        }
        steps = _next_steps(_attempt_records(case_rows), case_rules, True)
        latest_steps[latest["id"]] = steps
        can_practice[case_id] = steps["can_practice"]

    # A hidden case can't be played on, so it offers no next step
    no_steps = {"can_retry": False, "can_reveal": False}
    return [
        row
        | (
            latest_steps.get(row["id"], no_steps)
            if row["visible"]
            else no_steps
        )
        | {
            "can_practice": row["visible"]
            and can_practice.get(row["case_id"], False)
        }
        for row in rows
    ]


# --- Writes ---


# Resume the open attempt at a case, or start the next one (a
# practice run when practice is set). Returns (session id, whether it
# was created).
def start_or_resume(
    pool: ConnectionPool, user: Actor, case_id: UUID, practice: bool = False
) -> tuple[UUID, bool]:
    with transaction(pool) as conn:
        # Hidden and missing cases look the same (S7)
        case = case_db.find_visible_case(conn, case_id, user.organization_id)
        if case is None:
            raise not_found("Case")

        session_db.lock_user(conn, user.id)
        rows = session_db.list_attempts(
            conn, user.id, case_id, with_practice=True
        )
        open_attempt = next(
            (row for row in rows if row["status"] == "in_progress"), None
        )
        if open_attempt:
            return open_attempt["id"], False

        scored = _attempt_records([r for r in rows if not r["is_practice"]])
        case_rules = {
            "difficulty": case["difficulty"],
            "starting_moves": case["starting_moves"],
        }
        if practice:
            runs = max(
                (r["attempt"] for r in rows if r["is_practice"]), default=0
            )
            new = next_practice(scored, runs, **case_rules)
        else:
            new = next_attempt(scored, **case_rules)
        session_id = session_db.insert_session(
            conn, user.id, case_id, new, practice=practice
        )
        return session_id, True


# Spend an investigation or a free hint and unlock its result
def take_action(
    pool: ConnectionPool, user: Actor, session_id: UUID, action_id: UUID
) -> None:
    with transaction(pool) as conn:
        row = _lock_or_not_found(conn, session_id, user)
        action = session_db.find_case_action(conn, row["case_id"], action_id)
        if action is None:
            raise not_found("Action")

        taken = session_db.find_taken_actions(conn, session_id)
        session = replace(
            _as_session(row),
            taken_action_ids=tuple(a["id"] for a in taken),
            hints_used=sum(a["kind"] == "consult" for a in taken),
        )
        after = spend_move(
            session, Action(**action), hint_limit=row["hint_limit"]
        )
        session_db.record_action(conn, session_id, row["case_id"], action_id)
        session_db.save_progress(conn, session_id, after)


# Ask ARIA a question: costs moves and points, answered by the stub
def ask_aria(
    pool: ConnectionPool, user: Actor, session_id: UUID, body: str
) -> dict:
    with transaction(pool) as conn:
        row = _lock_or_not_found(conn, session_id, user)
        after = ask_question(_as_session(row))
        question = session_db.record_question(conn, session_id, body)
        session_db.save_progress(conn, session_id, after)
        return question | {"answer": ARIA_STUB_ANSWER}


# Submit the attempt's one diagnosis (S11); the server alone decides
# whether it is right and what it scores (S10)
def submit_diagnosis(
    pool: ConnectionPool,
    user: Actor,
    session_id: UUID,
    *,
    category_id: UUID,
    confidence: str,
) -> dict:
    with transaction(pool) as conn:
        row = _lock_or_not_found(conn, session_id, user)
        if not session_db.category_exists(conn, category_id):
            raise HttpError(400, "INVALID_INPUT", "Unknown category")

        session = _as_session(row)
        is_correct = category_id == row["correct_category_id"]
        # Scored for every run so practice gets the same status and
        # confidence checks (H14); practice runs then never score
        score = score_submission(
            session, is_correct=is_correct, confidence=confidence
        )
        if row["is_practice"]:
            score = 0
        session_db.record_submission(
            conn,
            session_id,
            category_id=category_id,
            confidence=confidence,
            is_correct=is_correct,
            score=score,
        )
        session_db.save_progress(
            conn, session_id, replace(session, status="submitted")
        )
        return {"is_correct": is_correct, "score": score}


# Give up on the case and see the answer; only from its latest, ended
# attempt, and it finishes the case for this player
def reveal(pool: ConnectionPool, user: Actor, session_id: UUID) -> None:
    with transaction(pool) as conn:
        # Same lock order as start_or_resume (user first): no deadlocks
        session_db.lock_user(conn, user.id)
        row = _lock_or_not_found(conn, session_id, user)
        if row["is_practice"]:
            raise DomainError(
                "PRACTICE_RUN", "A practice run can't reveal the answer"
            )
        rows = session_db.list_attempts(conn, user.id, row["case_id"])
        if reveal_solution(_attempt_records(rows)) != row["attempt"]:
            raise DomainError("NOT_LATEST_ATTEMPT", "Reveal the latest try")
        session_db.mark_revealed(conn, session_id)


# --- Notes ---


# Add a private note to the caller's session. The session row is
# locked first so two tabs can't both slip past the cap.
def add_note(
    pool: ConnectionPool, user: Actor, session_id: UUID, body: str
) -> dict:
    with transaction(pool) as conn:
        _lock_or_not_found(conn, session_id, user)
        if session_db.count_notes(conn, session_id) >= MAX_NOTES_PER_SESSION:
            raise DomainError(
                "NOTE_LIMIT",
                f"A session can hold up to {MAX_NOTES_PER_SESSION} notes."
                " Delete one to add another.",
            )
        note = session_db.insert_own_note(
            conn, session_id, user.id, user.organization_id, body
        )
    if note is None:
        raise not_found("Session")
    return note
