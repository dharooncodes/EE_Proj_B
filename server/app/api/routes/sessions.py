# Author:      Wajid Ali Saleem Chaudhry
# Description: /sessions — playing a case. Every route acts only on
#              the caller's own sessions (S6); moves and scores are
#              decided on the server (S10, S11).

from uuid import UUID

from fastapi import APIRouter, Depends, Response
from psycopg_pool import ConnectionPool

from app.api.deps import (
    current_user,
    get_pool,
    note_id_param,
    session_id_param,
)
from app.api.errors import not_found
from app.api.schemas import (
    AddNote,
    AskQuestion,
    Note,
    QuestionResult,
    SessionSummary,
    SessionView,
    StartSession,
    SubmissionResult,
    SubmitDiagnosis,
    TakeAction,
)
from app.db.sessions import (
    delete_own_note,
    insert_own_note,
    update_own_note,
)
from app.domain.models import Actor
from app.services import play

router = APIRouter(prefix="/sessions")

# Shared dependencies, so each route stays short. The caller is
# checked first, so no token means 401 even for a malformed id.
Player = Depends(current_user)
Pool = Depends(get_pool)
SessionId = Depends(session_id_param)
NoteId = Depends(note_id_param)


# Start or resume an attempt at a case, or a practice run of a
# finished one (201 new, 200 resumed)
@router.post("", response_model=SessionView, status_code=201)
def start_session(
    body: StartSession,
    response: Response,
    user: Actor = Player,
    pool: ConnectionPool = Pool,
):
    session_id, created = play.start_or_resume(
        pool, user, body.case_id, body.practice
    )
    if not created:
        response.status_code = 200
    return play.describe_session(pool, session_id, user.id)


# The caller's own attempts at every case, newest first
@router.get("", response_model=list[SessionSummary])
def list_sessions(user: Actor = Player, pool: ConnectionPool = Pool):
    return play.list_sessions(pool, user.id)


# Current state of one of the caller's attempts
@router.get("/{session_id}", response_model=SessionView)
def read_session(
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    return play.describe_session(pool, session_id, user.id)


# Spend a move (or a free hint); 201 as it records a new action. The
# reply is the whole session, which includes the action's result.
@router.post(
    "/{session_id}/actions", response_model=SessionView, status_code=201
)
def take_action(
    body: TakeAction,
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    play.take_action(pool, user, session_id, body.action_id)
    return play.describe_session(pool, session_id, user.id)


# Ask ARIA (stub) — costs moves and points like any question
@router.post(
    "/{session_id}/questions", response_model=QuestionResult, status_code=201
)
def ask_question(
    body: AskQuestion,
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    question = play.ask_aria(pool, user, session_id, body.body)
    return {
        "question": question,
        "session": play.describe_session(pool, session_id, user.id),
    }


# Private working notes; allowed even after the attempt ends, but not
# once the case is hidden from the player (same rule as play, S7)
@router.post("/{session_id}/notes", response_model=Note, status_code=201)
def add_note(
    body: AddNote,
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    with pool.connection() as conn:
        note = insert_own_note(
            conn, session_id, user.id, user.organization_id, body.body
        )
    if note is None:
        raise not_found("Session")
    return note


# Replace a note's text; same visibility rule as adding one
@router.put("/{session_id}/notes/{note_id}", response_model=Note)
def edit_note(
    body: AddNote,
    user: Actor = Player,
    session_id: UUID = SessionId,
    note_id: UUID = NoteId,
    pool: ConnectionPool = Pool,
):
    with pool.connection() as conn:
        note = update_own_note(
            conn,
            note_id,
            session_id,
            user.id,
            user.organization_id,
            body.body,
        )
    if note is None:
        raise not_found("Note")
    return note


# Remove a note for good (204, no body)
@router.delete("/{session_id}/notes/{note_id}", status_code=204)
def delete_note(
    user: Actor = Player,
    session_id: UUID = SessionId,
    note_id: UUID = NoteId,
    pool: ConnectionPool = Pool,
):
    with pool.connection() as conn:
        deleted = delete_own_note(
            conn, note_id, session_id, user.id, user.organization_id
        )
    if not deleted:
        raise not_found("Note")
    return Response(status_code=204)


# Submit the diagnosis; ends the attempt and stores its score
@router.post(
    "/{session_id}/submission",
    response_model=SubmissionResult,
    status_code=201,
)
def submit(
    body: SubmitDiagnosis,
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    result = play.submit_diagnosis(
        pool,
        user,
        session_id,
        category_id=body.hypothesis_category_id,
        confidence=body.confidence,
    )
    session = play.describe_session(pool, session_id, user.id)
    return result | {"session": session}


# Give up and see the answer; finishes the case for this player
@router.post("/{session_id}/reveal", response_model=SessionView)
def reveal(
    user: Actor = Player,
    session_id: UUID = SessionId,
    pool: ConnectionPool = Pool,
):
    play.reveal(pool, user, session_id)
    return play.describe_session(pool, session_id, user.id)
