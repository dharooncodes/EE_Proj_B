# Author:      Wajid Ali Saleem Chaudhry
# Description: Queries for attempts (player_sessions) and what happens
#              in them. Every read is filtered by the caller's user id
#              (S6); writes that spend moves run on a locked row.

from uuid import UUID

from psycopg import Connection

from app.db.cases import VISIBLE_CASE

# Session columns plus the case rules needed to play it
SESSION_COLUMNS = """
    ps.id, ps.case_id, ps.attempt, ps.is_practice, ps.status,
    ps.moves_remaining,
    ps.starting_points, ps.points_remaining, ps.revealed_at,
    ps.started_at, ps.completed_at,
    c.difficulty, c.starting_moves, c.hint_limit
"""

# --- Locks ---


# Serialise one player's attempt bookkeeping (start, retry, reveal)
# so two simultaneous requests cannot both create attempt N
def lock_user(conn: Connection, user_id: UUID) -> None:
    conn.execute(
        "select 1 from users where id = %(user_id)s for update",
        {"user_id": user_id},
    )


# The caller's session, locked until the transaction ends so moves are
# never spent twice. None if it is not theirs (S6) or its case is no
# longer visible to them — unpublished for a fix, or they left the
# owning org (S7).
def lock_own_session(
    conn: Connection, session_id: UUID, user_id: UUID, org_id: UUID | None
) -> dict | None:
    return conn.execute(
        f"""
        select {SESSION_COLUMNS}, c.correct_category_id
          from player_sessions ps
          join cases c on c.id = ps.case_id
         where ps.id = %(session_id)s and ps.user_id = %(user_id)s
           and {VISIBLE_CASE}
           for update of ps
        """,
        {"session_id": session_id, "user_id": user_id, "org_id": org_id},
    ).fetchone()


# --- Attempts ---


# All of the caller's attempts, newest first. Not filtered by case
# visibility: a player's own history stays readable, with `visible`
# false once the case is hidden from them (M13). Coalesced: with no
# org, the org test is null rather than false.
def list_own_sessions(
    conn: Connection, user_id: UUID, org_id: UUID | None
) -> list[dict]:
    return conn.execute(
        f"""
        select ps.id, ps.case_id, c.title as case_title,
               coalesce(({VISIBLE_CASE}), false) as visible,
               c.difficulty, c.starting_moves, ps.attempt,
               ps.is_practice, ps.status,
               ps.moves_remaining, ps.points_remaining, ps.revealed_at,
               ps.revealed_at is not null as revealed,
               s.is_correct, s.score_delta as score,
               s.confidence_level::text as confidence,
               ps.started_at, ps.completed_at
          from player_sessions ps
          join cases c on c.id = ps.case_id
          left join submissions s on s.session_id = ps.id
         where ps.user_id = %(user_id)s
         order by ps.started_at desc, ps.attempt desc
        """,
        {"user_id": user_id, "org_id": org_id},
    ).fetchall()


# Every scored attempt the player has made at a case, oldest first;
# with_practice adds the practice runs (after the scored attempts)
def list_attempts(
    conn: Connection,
    user_id: UUID,
    case_id: UUID,
    with_practice: bool = False,
) -> list[dict]:
    return conn.execute(
        """
        select ps.id, ps.attempt, ps.is_practice, ps.status,
               ps.revealed_at is not null as revealed,
               s.is_correct, s.confidence_level::text as confidence
          from player_sessions ps
          left join submissions s on s.session_id = ps.id
         where ps.user_id = %(user_id)s and ps.case_id = %(case_id)s
           and (%(with_practice)s or not ps.is_practice)
         order by ps.is_practice, ps.attempt
        """,
        {
            "user_id": user_id,
            "case_id": case_id,
            "with_practice": with_practice,
        },
    ).fetchall()


# Insert a new attempt computed by next_attempt (or a practice run
# from next_practice); returns its id
def insert_session(
    conn: Connection,
    user_id: UUID,
    case_id: UUID,
    new,
    practice: bool = False,
) -> UUID:
    row = conn.execute(
        """
        insert into player_sessions (
          user_id, case_id, attempt, is_practice, moves_remaining,
          starting_points, points_remaining
        ) values (
          %(user_id)s, %(case_id)s, %(attempt)s, %(practice)s, %(moves)s,
          %(points)s, %(points)s
        )
        returning id
        """,
        {
            "user_id": user_id,
            "case_id": case_id,
            "attempt": new.attempt,
            "practice": practice,
            "moves": new.moves_remaining,
            "points": new.starting_points,
        },
    ).fetchone()
    return row["id"]


# Save moves, pool and status; an ended attempt gets completed_at
def save_progress(conn: Connection, session_id: UUID, session) -> None:
    conn.execute(
        """
        update player_sessions
           set moves_remaining = %(moves)s,
               points_remaining = %(points)s,
               status = %(status)s::session_status,
               completed_at = case
                 when %(status)s::session_status = 'in_progress' then null
                 else coalesce(completed_at, now())
               end
         where id = %(session_id)s
        """,
        {
            "session_id": session_id,
            "moves": session.moves_remaining,
            "points": session.points_remaining,
            "status": session.status,
        },
    )


# Mark an ended attempt as revealed (the case is then finished)
def mark_revealed(conn: Connection, session_id: UUID) -> None:
    conn.execute(
        """
        update player_sessions set revealed_at = now()
         where id = %(session_id)s
        """,
        {"session_id": session_id},
    )


# --- Actions, questions, notes, submissions ---


# Actions already taken this attempt, with their kind
def find_taken_actions(conn: Connection, session_id: UUID) -> list[dict]:
    return conn.execute(
        """
        select sa.investigation_action_id as id, ia.kind::text as kind
          from session_actions sa
          join investigation_actions ia
            on ia.id = sa.investigation_action_id
         where sa.session_id = %(session_id)s
        """,
        {"session_id": session_id},
    ).fetchall()


# An action of this case (with its cost), or None
def find_case_action(
    conn: Connection, case_id: UUID, action_id: UUID
) -> dict | None:
    return conn.execute(
        """
        select id, case_id, kind::text as kind, cost
          from investigation_actions
         where id = %(action_id)s and case_id = %(case_id)s
        """,
        {"action_id": action_id, "case_id": case_id},
    ).fetchone()


# Append to the move log (S10 audit trail)
def record_action(
    conn: Connection, session_id: UUID, case_id: UUID, action_id: UUID
) -> None:
    conn.execute(
        """
        insert into session_actions (
          session_id, case_id, investigation_action_id
        ) values (%(session_id)s, %(case_id)s, %(action_id)s)
        """,
        {"session_id": session_id, "case_id": case_id, "action_id": action_id},
    )


# Append an ARIA question to the log
def record_question(conn: Connection, session_id: UUID, body: str) -> dict:
    return conn.execute(
        """
        insert into session_questions (session_id, body)
        values (%(session_id)s, %(body)s)
        returning id, body, asked_at
        """,
        {"session_id": session_id, "body": body},
    ).fetchone()


# How many notes a session has
def count_notes(conn: Connection, session_id: UUID) -> int:
    row = conn.execute(
        "select count(*) as n from session_notes"
        " where session_id = %(session_id)s",
        {"session_id": session_id},
    ).fetchone()
    return row["n"]


# Add a note to the caller's own session on a case they can still
# see; None if it is not theirs or the case is hidden (S6, S7)
def insert_own_note(
    conn: Connection,
    session_id: UUID,
    user_id: UUID,
    org_id: UUID | None,
    body: str,
) -> dict | None:
    return conn.execute(
        f"""
        insert into session_notes (session_id, body)
        select ps.id, %(body)s
          from player_sessions ps
          join cases c on c.id = ps.case_id
         where ps.id = %(session_id)s and ps.user_id = %(user_id)s
           and {VISIBLE_CASE}
        returning id, body, created_at, updated_at
        """,
        {
            "session_id": session_id,
            "user_id": user_id,
            "org_id": org_id,
            "body": body,
        },
    ).fetchone()


# Rewrite one of the caller's notes on a case they can still see;
# None if the note, session or case is not theirs to edit (S6, S7)
def update_own_note(
    conn: Connection,
    note_id: UUID,
    session_id: UUID,
    user_id: UUID,
    org_id: UUID | None,
    body: str,
) -> dict | None:
    return conn.execute(
        f"""
        update session_notes n
           set body = %(body)s, updated_at = now()
          from player_sessions ps
          join cases c on c.id = ps.case_id
         where n.id = %(note_id)s and n.session_id = %(session_id)s
           and ps.id = n.session_id and ps.user_id = %(user_id)s
           and {VISIBLE_CASE}
        returning n.id, n.body, n.created_at, n.updated_at
        """,
        {
            "note_id": note_id,
            "session_id": session_id,
            "user_id": user_id,
            "org_id": org_id,
            "body": body,
        },
    ).fetchone()


# Remove one of the caller's notes, same rules as editing; False if
# there was nothing of theirs to delete
def delete_own_note(
    conn: Connection,
    note_id: UUID,
    session_id: UUID,
    user_id: UUID,
    org_id: UUID | None,
) -> bool:
    deleted = conn.execute(
        f"""
        delete from session_notes n
         using player_sessions ps
          join cases c on c.id = ps.case_id
         where n.id = %(note_id)s and n.session_id = %(session_id)s
           and ps.id = n.session_id and ps.user_id = %(user_id)s
           and {VISIBLE_CASE}
        returning n.id
        """,
        {
            "note_id": note_id,
            "session_id": session_id,
            "user_id": user_id,
            "org_id": org_id,
        },
    ).fetchone()
    return deleted is not None


# Store the one submission for this attempt (S11)
def record_submission(
    conn: Connection,
    session_id: UUID,
    *,
    category_id: UUID,
    confidence: str,
    is_correct: bool,
    score: int,
) -> None:
    conn.execute(
        """
        insert into submissions (
          session_id, hypothesis_category_id, confidence_level,
          is_correct, score_delta
        ) values (
          %(session_id)s, %(category_id)s,
          %(confidence)s::confidence_level,
          %(is_correct)s, %(score)s
        )
        """,
        {
            "session_id": session_id,
            "category_id": category_id,
            "confidence": confidence,
            "is_correct": is_correct,
            "score": score,
        },
    )


# Whether the category id exists (answer options are shared)
def category_exists(conn: Connection, category_id: UUID) -> bool:
    row = conn.execute(
        "select 1 from hypothesis_categories where id = %(id)s",
        {"id": category_id},
    ).fetchone()
    return row is not None


# --- Full read for GET /sessions/{id} ---


# The caller's session with everything unlocked so far; None if the
# session is missing, belongs to someone else (S6) or its case is no
# longer visible to them — unpublished or they left the org (S7, M13)
def find_own_session_view(
    conn: Connection, session_id: UUID, user_id: UUID, org_id: UUID | None
) -> dict | None:
    session = conn.execute(
        f"""
        select {SESSION_COLUMNS}
          from player_sessions ps
          join cases c on c.id = ps.case_id
         where ps.id = %(session_id)s and ps.user_id = %(user_id)s
           and {VISIBLE_CASE}
        """,
        {"session_id": session_id, "user_id": user_id, "org_id": org_id},
    ).fetchone()
    if session is None:
        return None

    params = {"session_id": session_id, "case_id": session["case_id"]}

    # All rows of one query about this session
    def rows(sql: str) -> list[dict]:
        return conn.execute(sql, params).fetchall()

    # Only results the player has paid for (S8)
    actions = rows(
        """
        select ia.id, ia.kind::text as kind, ia.label, ia.cost,
               ia.result_title, ia.result_body, ia.result_medical_detail,
               sa.spent_at
          from session_actions sa
          join investigation_actions ia
            on ia.id = sa.investigation_action_id
         where sa.session_id = %(session_id)s
         order by sa.spent_at, ia.position
        """
    )
    # Known from the start, or unlocked by an action taken
    symptoms = rows(
        """
        select s.name, s.is_key_symptom
          from symptoms s
         where s.case_id = %(case_id)s
           and (s.revealed_by_action_id is null
             or s.revealed_by_action_id in (
               select investigation_action_id from session_actions
                where session_id = %(session_id)s))
         order by s.name
        """
    )
    questions = rows(
        """
        select id, body, asked_at from session_questions
         where session_id = %(session_id)s order by asked_at, id
        """
    )
    notes = rows(
        """
        select id, body, created_at, updated_at from session_notes
         where session_id = %(session_id)s order by created_at, id
        """
    )
    submission = rows(
        """
        select hypothesis_category_id, confidence_level::text as confidence,
               is_correct, score_delta as score, submitted_at
          from submissions where session_id = %(session_id)s
        """
    )

    return session | {
        "hints_used": sum(a["kind"] == "consult" for a in actions),
        "actions": actions,
        "symptoms": symptoms,
        "questions": questions,
        "notes": notes,
        "submission": submission[0] if submission else None,
    }


# Correct answer for a case, used only once the player may see it
def find_correct_category(conn: Connection, case_id: UUID) -> dict | None:
    return conn.execute(
        """
        select hc.id, hc.slug, hc.name
          from cases c
          join hypothesis_categories hc on hc.id = c.correct_category_id
         where c.id = %(case_id)s
        """,
        {"case_id": case_id},
    ).fetchone()
