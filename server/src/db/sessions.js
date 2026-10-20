// Author:      Wajid Ali Saleem Chaudhry
// Description: Queries for attempts (player_sessions) and what happens
//              in them. Every read is filtered by the caller's user id
//              (S6); writes that spend moves run on a locked row.

import { visibleCase } from "./cases.js"

// Session columns, camelCased for the domain functions
const SESSION_COLUMNS = `ps.id, ps.case_id as "caseId", ps.attempt,
  ps.status, ps.moves_remaining as "movesRemaining",
  ps.starting_points as "startingPoints",
  ps.points_remaining as "pointsRemaining",
  ps.revealed_at as "revealedAt", ps.started_at as "startedAt",
  ps.completed_at as "completedAt"`

// The case's game rules, needed to spend moves and plan retries
const CASE_RULE_COLUMNS = `c.difficulty, c.starting_moves as
  "startingMoves", c.hint_limit as "hintLimit"`

// --- Locks ---

// Serialise one player's attempt bookkeeping (start, retry, reveal)
// so two simultaneous requests cannot both create attempt N
export async function lockUser(client, userId) {
  await client.query(`select 1 from users where id = $1 for update`, [userId])
}

// The caller's session plus its case's rules, locked until the
// transaction ends so moves are never spent twice. Null if it is not
// theirs (S6) or its case is no longer visible to them — unpublished
// for a fix, or they left the owning org (S7).
export async function lockOwnSession(client, sessionId, user) {
  const { rows } = await client.query(
    `select ${SESSION_COLUMNS}, ${CASE_RULE_COLUMNS},
            c.correct_category_id as "correctCategoryId"
       from player_sessions ps
       join cases c on c.id = ps.case_id
      where ps.id = $1 and ps.user_id = $2 and ${visibleCase("$3")}
        for update of ps`,
    [sessionId, user.id, user.organizationId],
  )
  return rows[0] ?? null
}

// --- Attempts ---

// Every attempt the player has made at a case, in the shape the
// domain's nextAttempt / revealSolution expect
export async function listAttempts(db, userId, caseId) {
  const { rows } = await db.query(
    `select ps.id, ps.attempt, ps.status,
            ps.revealed_at is not null as revealed,
            s.is_correct as "isCorrect",
            s.confidence_level as confidence
       from player_sessions ps
       left join submissions s on s.session_id = ps.id
      where ps.user_id = $1 and ps.case_id = $2
      order by ps.attempt`,
    [userId, caseId],
  )
  return rows.map((row) => ({ ...row, isCorrect: row.isCorrect ?? null }))
}

// Insert a new attempt computed by nextAttempt; returns its id
export async function insertSession(client, userId, caseId, next) {
  const { rows } = await client.query(
    `insert into player_sessions (
       user_id, case_id, attempt, moves_remaining, starting_points,
       points_remaining
     ) values ($1, $2, $3, $4, $5, $6)
     returning id`,
    [
      userId,
      caseId,
      next.attempt,
      next.movesRemaining,
      next.startingPoints,
      next.pointsRemaining,
    ],
  )
  return rows[0].id
}

// Save moves, pool and status; an ended attempt gets completed_at
export async function saveProgress(client, session) {
  await client.query(
    `update player_sessions
        set moves_remaining = $2,
            points_remaining = $3,
            status = $4::session_status,
            completed_at = case
              when $4::session_status = 'in_progress' then null
              else coalesce(completed_at, now())
            end
      where id = $1`,
    [
      session.id,
      session.movesRemaining,
      session.pointsRemaining,
      session.status,
    ],
  )
}

// Mark an ended attempt as revealed (the case is then finished)
export async function markRevealed(client, sessionId) {
  await client.query(
    `update player_sessions set revealed_at = now() where id = $1`,
    [sessionId],
  )
}

// --- Actions, questions, notes, submissions ---

// Action ids already taken this attempt and how many were hints
export async function findTakenActions(db, sessionId) {
  const { rows } = await db.query(
    `select sa.investigation_action_id as id, ia.kind
       from session_actions sa
       join investigation_actions ia on ia.id = sa.investigation_action_id
      where sa.session_id = $1`,
    [sessionId],
  )
  return {
    takenActionIds: rows.map((row) => row.id),
    hintsUsed: rows.filter((row) => row.kind === "consult").length,
  }
}

// An action of this case (with its cost), or null
export async function findCaseAction(db, caseId, actionId) {
  const { rows } = await db.query(
    `select id, case_id as "caseId", kind, cost
       from investigation_actions
      where id = $1 and case_id = $2`,
    [actionId, caseId],
  )
  return rows[0] ?? null
}

// Append to the move log (S10 audit trail)
export async function recordAction(client, session, actionId) {
  await client.query(
    `insert into session_actions (
       session_id, case_id, investigation_action_id
     ) values ($1, $2, $3)`,
    [session.id, session.caseId, actionId],
  )
}

// Append an ARIA question to the log
export async function recordQuestion(client, sessionId, body) {
  const { rows } = await client.query(
    `insert into session_questions (session_id, body) values ($1, $2)
     returning id, body, asked_at as "askedAt"`,
    [sessionId, body],
  )
  return rows[0]
}

// Add a note to the caller's own session; null if it is not theirs
export async function insertOwnNote(db, sessionId, userId, body) {
  const { rows } = await db.query(
    `insert into session_notes (session_id, body)
     select ps.id, $3 from player_sessions ps
      where ps.id = $1 and ps.user_id = $2
     returning id, body, created_at as "createdAt"`,
    [sessionId, userId, body],
  )
  return rows[0] ?? null
}

// Store the one submission for this attempt (S11)
export async function recordSubmission(client, sessionId, submission) {
  await client.query(
    `insert into submissions (
       session_id, hypothesis_category_id, confidence_level, is_correct,
       score_delta
     ) values ($1, $2, $3, $4, $5)`,
    [
      sessionId,
      submission.hypothesisCategoryId,
      submission.confidence,
      submission.isCorrect,
      submission.score,
    ],
  )
}

// Whether the category id exists (answer options are shared)
export async function categoryExists(db, categoryId) {
  const { rowCount } = await db.query(
    `select 1 from hypothesis_categories where id = $1`,
    [categoryId],
  )
  return rowCount === 1
}

// --- Full read for GET /sessions/:id ---

// The caller's session with everything unlocked so far; null if the
// session is missing or belongs to someone else (S6)
export async function findOwnSessionView(db, sessionId, userId) {
  const { rows } = await db.query(
    `select ${SESSION_COLUMNS}, ${CASE_RULE_COLUMNS}
       from player_sessions ps
       join cases c on c.id = ps.case_id
      where ps.id = $1 and ps.user_id = $2`,
    [sessionId, userId],
  )
  const session = rows[0]
  if (!session) return null

  const [actions, symptoms, questions, notes, submission] = await Promise.all([
    // Only results the player has paid for (S8)
    db.query(
      `select ia.id, ia.kind, ia.label, ia.cost,
                ia.result_title as "resultTitle",
                ia.result_body as "resultBody",
                ia.result_medical_detail as "resultMedicalDetail",
                sa.spent_at as "spentAt"
           from session_actions sa
           join investigation_actions ia
             on ia.id = sa.investigation_action_id
          where sa.session_id = $1
          order by sa.spent_at, ia.position`,
      [sessionId],
    ),
    // Known from the start, or unlocked by an action taken
    db.query(
      `select s.name, s.is_key_symptom as "isKeySymptom"
           from symptoms s
          where s.case_id = $2
            and (s.revealed_by_action_id is null
              or s.revealed_by_action_id in (
                select investigation_action_id from session_actions
                 where session_id = $1))
          order by s.name`,
      [sessionId, session.caseId],
    ),
    db.query(
      `select id, body, asked_at as "askedAt" from session_questions
          where session_id = $1 order by asked_at, id`,
      [sessionId],
    ),
    db.query(
      `select id, body, created_at as "createdAt" from session_notes
          where session_id = $1 order by created_at, id`,
      [sessionId],
    ),
    db.query(
      `select hypothesis_category_id as "hypothesisCategoryId",
                confidence_level as confidence,
                is_correct as "isCorrect", score_delta as score,
                submitted_at as "submittedAt"
           from submissions where session_id = $1`,
      [sessionId],
    ),
  ])

  return {
    ...session,
    hintsUsed: actions.rows.filter((a) => a.kind === "consult").length,
    actions: actions.rows,
    symptoms: symptoms.rows,
    questions: questions.rows,
    notes: notes.rows,
    submission: submission.rows[0] ?? null,
  }
}

// Correct answer for a case, used only once the player may see it
export async function findCorrectCategory(db, caseId) {
  const { rows } = await db.query(
    `select hc.id, hc.slug, hc.name
       from cases c
       join hypothesis_categories hc on hc.id = c.correct_category_id
      where c.id = $1`,
    [caseId],
  )
  return rows[0] ?? null
}
