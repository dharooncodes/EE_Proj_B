// Author:      Wajid Ali Saleem Chaudhry
// Description: Unit tests for retries (75% then 50% of the pool) and
//              revealing the solution.

import { describe, expect, it } from "vitest"

import { nextAttempt, revealSolution } from "../../src/domain/attempts.js"
import { expectDomainError } from "./expectDomainError.js"

const CASE = { difficulty: "medium", startingMoves: 10 }

// One ended (or running) attempt as the API would load it
const attempt = (n, overrides = {}) => ({
  attempt: n,
  status: "submitted",
  isCorrect: false,
  confidence: "reasonably_confident",
  revealed: false,
  ...overrides,
})

const failed = (n) =>
  attempt(n, { status: "failed", isCorrect: null, confidence: null })

// --- nextAttempt ---

describe("nextAttempt", () => {
  it("starts attempt 1 with the full pool and the case's moves", () => {
    expect(nextAttempt([], CASE)).toEqual({
      attempt: 1,
      movesRemaining: 10,
      startingPoints: 1000,
      pointsRemaining: 1000,
    })
  })

  it("retries at 75% after a wrong answer, with moves reset", () => {
    expect(nextAttempt([attempt(1)], CASE)).toEqual({
      attempt: 2,
      movesRemaining: 10,
      startingPoints: 750,
      pointsRemaining: 750,
    })
  })

  it("retries at 50% after two misses", () => {
    expect(nextAttempt([attempt(1), attempt(2)], CASE).startingPoints).toBe(500)
  })

  it("treats an emptied pool like a wrong answer", () => {
    expect(nextAttempt([failed(1)], CASE).attempt).toBe(2)
  })

  it("uses the latest attempt even if the list is out of order", () => {
    expect(nextAttempt([attempt(2), attempt(1)], CASE).attempt).toBe(3)
  })

  it("burns a retry when a wrong answer was 'certain'", () => {
    const certain = attempt(1, { confidence: "certain" })

    expect(nextAttempt([certain], CASE).attempt).toBe(3)
  })

  it("leaves no retries after a 'certain' miss on attempt 2", () => {
    const certain = attempt(2, { confidence: "certain" })

    expectDomainError(
      () => nextAttempt([attempt(1), certain], CASE),
      "NO_ATTEMPTS_LEFT",
    )
  })

  it("allows no fourth attempt", () => {
    expectDomainError(
      () => nextAttempt([attempt(1), attempt(2), attempt(3)], CASE),
      "NO_ATTEMPTS_LEFT",
    )
  })

  it("refuses while an attempt is still being played", () => {
    expectDomainError(
      () => nextAttempt([attempt(1, { status: "in_progress" })], CASE),
      "ATTEMPT_IN_PROGRESS",
    )
  })

  it("refuses once the case is solved", () => {
    expectDomainError(
      () => nextAttempt([attempt(1, { isCorrect: true })], CASE),
      "CASE_SOLVED",
    )
  })

  it("refuses once the solution was revealed", () => {
    expectDomainError(
      () => nextAttempt([attempt(1, { revealed: true })], CASE),
      "SOLUTION_REVEALED",
    )
  })
})

// --- revealSolution ---

describe("revealSolution", () => {
  it("marks the latest ended attempt as the one revealed", () => {
    expect(revealSolution([attempt(1), failed(2)])).toBe(2)
  })

  it("is allowed once every attempt is used up", () => {
    expect(revealSolution([attempt(1), attempt(2), attempt(3)])).toBe(3)
  })

  it("needs at least one ended attempt", () => {
    expectDomainError(() => revealSolution([]), "NOT_ATTEMPTED")
  })

  it("refuses while an attempt is still being played", () => {
    expectDomainError(
      () => revealSolution([attempt(1), attempt(2, { status: "in_progress" })]),
      "ATTEMPT_IN_PROGRESS",
    )
  })

  it("refuses once the case is solved", () => {
    expectDomainError(
      () => revealSolution([attempt(1, { isCorrect: true })]),
      "CASE_SOLVED",
    )
  })

  it("refuses to reveal twice", () => {
    expectDomainError(
      () => revealSolution([attempt(1, { revealed: true })]),
      "SOLUTION_REVEALED",
    )
  })
})
