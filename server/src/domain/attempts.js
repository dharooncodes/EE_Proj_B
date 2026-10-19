// Author:      Wajid Ali Saleem Chaudhry
// Description: Attempts at a case — when a retry is allowed, what it
//              starts with, and when the solution may be revealed.

import { DomainError } from "./errors.js"
import { MAX_ATTEMPTS } from "./rules.js"
import { startingPoints } from "./scoring.js"

// Throw if the player's history on this case rules out a new outcome
function assertCaseOpen(attempts) {
  if (attempts.some((a) => a.status === "in_progress")) {
    throw new DomainError("ATTEMPT_IN_PROGRESS", "Resume the open attempt")
  }
  if (attempts.some((a) => a.isCorrect === true)) {
    throw new DomainError("CASE_SOLVED", "This case is already solved")
  }
  if (attempts.some((a) => a.revealed)) {
    throw new DomainError("SOLUTION_REVEALED", "The solution was revealed")
  }
}

// The highest-numbered attempt, or undefined when there are none
function latest(attempts) {
  return attempts.reduce(
    (top, a) => (top === undefined || a.attempt > top.attempt ? a : top),
    undefined,
  )
}

// A confident wrong answer costs an extra retry (risk for "certain")
function burnsRetry(attempt) {
  return attempt.isCorrect === false && attempt.confidence === "certain"
}

// Number, moves and pool for the player's next attempt at a case
export function nextAttempt(attempts, { difficulty, startingMoves }) {
  assertCaseOpen(attempts)
  const last = latest(attempts)
  const number =
    last === undefined ? 1 : last.attempt + (burnsRetry(last) ? 2 : 1)
  if (number > MAX_ATTEMPTS) {
    throw new DomainError("NO_ATTEMPTS_LEFT", "No attempts left")
  }
  const points = startingPoints(difficulty, number)
  return {
    attempt: number,
    movesRemaining: startingMoves,
    startingPoints: points,
    pointsRemaining: points,
  }
}

// Attempt number to mark as revealed; ends the case for this player
export function revealSolution(attempts) {
  const last = latest(attempts)
  if (last === undefined) {
    throw new DomainError("NOT_ATTEMPTED", "Play the case first")
  }
  assertCaseOpen(attempts)
  return last.attempt
}
