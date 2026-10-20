// Author:      Wajid Ali Saleem Chaudhry
// Description: Points pool and submission scoring — the server alone
//              decides a score (S10); nothing here trusts the browser.

import { DomainError } from "./errors.js"
import {
  ATTEMPT_PERCENT,
  CONFIDENCE_PERCENT,
  DIFFICULTY_POINTS,
  MOVE_BONUS_PERCENT,
} from "./rules.js"

// Whole-number share of points; multiply first so integers stay exact
export function percentOf(points, percent) {
  return Math.round((points * percent) / 100)
}

// Pool an attempt starts with: the case's points scaled for retries
export function startingPoints(difficulty, attempt) {
  // Object.hasOwn so keys like "toString" are not mistaken for rules
  if (!Object.hasOwn(DIFFICULTY_POINTS, difficulty)) {
    throw new DomainError("INVALID_DIFFICULTY", "Unknown case difficulty")
  }
  if (!Object.hasOwn(ATTEMPT_PERCENT, attempt)) {
    throw new DomainError("INVALID_ATTEMPT", "Unknown attempt number")
  }
  return percentOf(DIFFICULTY_POINTS[difficulty], ATTEMPT_PERCENT[attempt])
}

// Throw unless the attempt is still being played
export function assertInProgress(session) {
  if (session.status !== "in_progress") {
    throw new DomainError("SESSION_LOCKED", "This attempt has ended")
  }
}

// Score for a diagnosis: 0 if wrong, else pool + move bonus, scaled
export function scoreSubmission(session, { isCorrect, confidence }) {
  assertInProgress(session)
  if (!Object.hasOwn(CONFIDENCE_PERCENT, confidence)) {
    throw new DomainError("INVALID_CONFIDENCE", "Unknown confidence level")
  }
  if (!isCorrect) return 0

  const perMove = percentOf(session.startingPoints, MOVE_BONUS_PERCENT)
  const earned = session.pointsRemaining + session.movesRemaining * perMove
  return percentOf(earned, CONFIDENCE_PERCENT[confidence])
}
