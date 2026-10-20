// Author:      Wajid Ali Saleem Chaudhry
// Description: Game flows for the Player API. Each one runs in a
//              single transaction on a locked row, asks the pure domain
//              functions what is allowed (S10), then writes the result.

import { nextAttempt, revealSolution } from "../domain/attempts.js"
import { DomainError } from "../domain/errors.js"
import { askQuestion, spendMove } from "../domain/moves.js"
import { scoreSubmission } from "../domain/scoring.js"
import { findVisibleCase } from "../db/cases.js"
import { withTransaction } from "../db/pool.js"
import {
  categoryExists,
  findCaseAction,
  findCorrectCategory,
  findOwnSessionView,
  findTakenActions,
  insertSession,
  listAttempts,
  lockOwnSession,
  lockUser,
  markRevealed,
  recordAction,
  recordQuestion,
  recordSubmission,
  saveProgress,
} from "../db/sessions.js"
import { HttpError, notFound } from "../middleware/errors.js"

// Reply to every ARIA question until the assistant exists (FR-10 is
// out of scope beyond this stub — BUILD_PLAN §10)
export const ARIA_STUB_ANSWER =
  "ARIA is not available yet. Your question has been logged."

// --- Helpers ---

// True when fn() runs without a domain rule refusing it
function permits(fn) {
  try {
    fn()
    return true
  } catch (error) {
    if (error instanceof DomainError) return false
    throw error
  }
}

// The caller's playable session locked for update, or a 404 (S6, S7)
async function lockOrNotFound(client, sessionId, user) {
  const session = await lockOwnSession(client, sessionId, user)
  if (!session) throw notFound("Session")
  return session
}

// --- Reads ---

// Session as the player may see it: progress, unlocked results, what
// they can do next, and the answer only once the case is finished
export async function describeSession(db, sessionId, userId) {
  const view = await findOwnSessionView(db, sessionId, userId)
  if (!view) throw notFound("Session")

  const attempts = await listAttempts(db, userId, view.caseId)
  const latest = attempts.at(-1)
  const isLatest = latest.id === view.id
  const finished = attempts.some((a) => a.isCorrect === true || a.revealed)
  const rules = {
    difficulty: view.difficulty,
    startingMoves: view.startingMoves,
  }

  return {
    ...view,
    canRetry: isLatest && permits(() => nextAttempt(attempts, rules)),
    canReveal: isLatest && permits(() => revealSolution(attempts)),
    // Never sent before the player solves or gives up (S8)
    correctCategory: finished
      ? await findCorrectCategory(db, view.caseId)
      : null,
  }
}

// --- Writes ---

// Resume the open attempt at a case, or start the next one. Returns
// { sessionId, created }.
export async function startOrResume(pool, user, caseId) {
  return withTransaction(pool, async (client) => {
    // Hidden and missing cases look the same (S7)
    const caseRow = await findVisibleCase(client, caseId, user.organizationId)
    if (!caseRow) throw notFound("Case")

    await lockUser(client, user.id)
    const attempts = await listAttempts(client, user.id, caseId)
    const open = attempts.find((a) => a.status === "in_progress")
    if (open) return { sessionId: open.id, created: false }

    const next = nextAttempt(attempts, {
      difficulty: caseRow.difficulty,
      startingMoves: caseRow.startingMoves,
    })
    const sessionId = await insertSession(client, user.id, caseId, next)
    return { sessionId, created: true }
  })
}

// Spend an investigation or a free hint and unlock its result
export async function takeAction(pool, user, sessionId, actionId) {
  await withTransaction(pool, async (client) => {
    const session = await lockOrNotFound(client, sessionId, user)
    const action = await findCaseAction(client, session.caseId, actionId)
    if (!action) throw notFound("Action")

    const taken = await findTakenActions(client, session.id)
    const next = spendMove({ ...session, ...taken }, action, {
      hintLimit: session.hintLimit,
    })
    await recordAction(client, session, action.id)
    await saveProgress(client, next)
  })
}

// Ask ARIA a question: costs moves and points, answered by the stub
export async function askAria(pool, user, sessionId, body) {
  return withTransaction(pool, async (client) => {
    const session = await lockOrNotFound(client, sessionId, user)
    const next = askQuestion(session)
    const question = await recordQuestion(client, session.id, body)
    await saveProgress(client, next)
    return { ...question, answer: ARIA_STUB_ANSWER }
  })
}

// Submit the attempt's one diagnosis (S11); the server alone decides
// whether it is right and what it scores (S10)
export async function submitDiagnosis(pool, user, sessionId, answer) {
  return withTransaction(pool, async (client) => {
    const session = await lockOrNotFound(client, sessionId, user)
    if (!(await categoryExists(client, answer.hypothesisCategoryId))) {
      throw new HttpError(400, "INVALID_INPUT", "Unknown category")
    }
    const isCorrect = answer.hypothesisCategoryId === session.correctCategoryId
    const score = scoreSubmission(session, {
      isCorrect,
      confidence: answer.confidence,
    })
    await recordSubmission(client, session.id, {
      ...answer,
      isCorrect,
      score,
    })
    await saveProgress(client, { ...session, status: "submitted" })
    return { isCorrect, score }
  })
}

// Give up on the case and see the answer; only from its latest,
// ended attempt, and it finishes the case for this player
export async function reveal(pool, user, sessionId) {
  await withTransaction(pool, async (client) => {
    // Same lock order as startOrResume (user first) — no deadlocks
    await lockUser(client, user.id)
    const session = await lockOrNotFound(client, sessionId, user)
    const attempts = await listAttempts(client, user.id, session.caseId)
    if (revealSolution(attempts) !== session.attempt) {
      throw new DomainError("NOT_LATEST_ATTEMPT", "Reveal the latest try")
    }
    await markRevealed(client, session.id)
  })
}
