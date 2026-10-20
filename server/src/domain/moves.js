// Author:      Wajid Ali Saleem Chaudhry
// Description: Spending moves — investigations, free hints and ARIA
//              questions — plus which symptoms the player has unlocked.
//              Every function returns a new session; inputs are never
//              mutated.

import { DomainError } from "./errors.js"
import {
  INVESTIGATION_POINTS_PERCENT,
  QUESTION_MOVE_COST,
  QUESTION_POINTS_PERCENT,
} from "./rules.js"
import { assertInProgress, percentOf } from "./scoring.js"

// Take moves and pool points; an empty pool fails the attempt
function charge(session, moves, pointsPercent) {
  if (moves > session.movesRemaining) {
    throw new DomainError("NOT_ENOUGH_MOVES", "Not enough moves left")
  }
  const cost = percentOf(session.startingPoints, pointsPercent)
  const pointsRemaining = Math.max(0, session.pointsRemaining - cost)
  return {
    ...session,
    movesRemaining: session.movesRemaining - moves,
    pointsRemaining,
    status: pointsRemaining === 0 ? "failed" : session.status,
  }
}

// Spend an investigation or a hint (consult) from this session's case
export function spendMove(session, action, { hintLimit }) {
  assertInProgress(session)
  if (action.caseId !== session.caseId) {
    throw new DomainError("WRONG_CASE", "Action belongs to another case")
  }
  if (session.takenActionIds.includes(action.id)) {
    throw new DomainError("ALREADY_TAKEN", "Action already taken")
  }
  const takenActionIds = [...session.takenActionIds, action.id]

  if (action.kind === "consult") {
    if (session.hintsUsed >= hintLimit) {
      throw new DomainError("NO_HINTS_LEFT", "No hints left for this case")
    }
    return { ...session, takenActionIds, hintsUsed: session.hintsUsed + 1 }
  }
  if (action.kind === "investigation") {
    const charged = charge(session, action.cost, INVESTIGATION_POINTS_PERCENT)
    return { ...charged, takenActionIds }
  }
  throw new DomainError("INVALID_ACTION_KIND", "Unknown action kind")
}

// Ask ARIA a yes/no question; repeatable, so nothing is marked taken
export function askQuestion(session) {
  assertInProgress(session)
  return charge(session, QUESTION_MOVE_COST, QUESTION_POINTS_PERCENT)
}

// Symptoms known from the start plus those the taken actions unlocked
export function revealedSymptoms(symptoms, takenActionIds) {
  const taken = new Set(takenActionIds)
  return symptoms.filter(
    (symptom) =>
      symptom.revealedByActionId === null ||
      taken.has(symptom.revealedByActionId),
  )
}
