// Author:      Wajid Ali Saleem Chaudhry
// Description: Unit tests for spending moves, ARIA questions and
//              which symptoms a player has unlocked.

import { describe, expect, it } from "vitest"

import {
  askQuestion,
  revealedSymptoms,
  spendMove,
} from "../../src/domain/moves.js"
import { expectDomainError } from "./expectDomainError.js"

const CASE_ID = "case-1"
const RULES = { hintLimit: 1 }

// A fresh first attempt on a medium case
const session = (overrides = {}) => ({
  caseId: CASE_ID,
  status: "in_progress",
  movesRemaining: 10,
  startingPoints: 1000,
  pointsRemaining: 1000,
  takenActionIds: [],
  hintsUsed: 0,
  ...overrides,
})

const investigation = (overrides = {}) => ({
  id: "ecg",
  caseId: CASE_ID,
  kind: "investigation",
  cost: 1,
  ...overrides,
})

const hint = { id: "nadia", caseId: CASE_ID, kind: "consult", cost: 0 }

// --- spendMove: investigations ---

describe("spendMove — investigations", () => {
  it("charges the action's moves and 5% of the pool", () => {
    const next = spendMove(session(), investigation({ cost: 2 }), RULES)

    expect(next.movesRemaining).toBe(8)
    expect(next.pointsRemaining).toBe(950)
    expect(next.takenActionIds).toEqual(["ecg"])
    expect(next.status).toBe("in_progress")
  })

  it("prices from the attempt's starting pool, not what is left", () => {
    const next = spendMove(
      session({ startingPoints: 750, pointsRemaining: 300 }),
      investigation(),
      RULES,
    )

    // 5% of 750 = 37.5, rounded to 38
    expect(next.pointsRemaining).toBe(262)
  })

  it("does not change the session it was given", () => {
    const before = session()
    spendMove(before, investigation(), RULES)

    expect(before).toEqual(session())
  })

  it("allows spending the last move", () => {
    const next = spendMove(
      session({ movesRemaining: 2 }),
      investigation({ cost: 2 }),
      RULES,
    )

    expect(next.movesRemaining).toBe(0)
  })

  it("rejects an action costing more moves than are left", () => {
    expectDomainError(
      () =>
        spendMove(
          session({ movesRemaining: 1 }),
          investigation({ cost: 2 }),
          RULES,
        ),
      "NOT_ENOUGH_MOVES",
    )
  })

  it("rejects an action already taken this attempt", () => {
    expectDomainError(
      () =>
        spendMove(session({ takenActionIds: ["ecg"] }), investigation(), RULES),
      "ALREADY_TAKEN",
    )
  })

  it("rejects another case's action", () => {
    expectDomainError(
      () => spendMove(session(), investigation({ caseId: "other" }), RULES),
      "WRONG_CASE",
    )
  })

  it.each(["submitted", "failed"])("rejects a move on a %s attempt", (s) => {
    expectDomainError(
      () => spendMove(session({ status: s }), investigation(), RULES),
      "SESSION_LOCKED",
    )
  })

  it("rejects an unknown action kind", () => {
    expectDomainError(
      () => spendMove(session(), investigation({ kind: "magic" }), RULES),
      "INVALID_ACTION_KIND",
    )
  })

  it("fails the attempt when the pool hits 0", () => {
    const next = spendMove(
      session({ pointsRemaining: 50 }),
      investigation(),
      RULES,
    )

    expect(next.pointsRemaining).toBe(0)
    expect(next.status).toBe("failed")
  })

  it("never lets the pool go below 0", () => {
    const next = spendMove(
      session({ pointsRemaining: 10 }),
      investigation(),
      RULES,
    )

    expect(next.pointsRemaining).toBe(0)
    expect(next.status).toBe("failed")
  })
})

// --- spendMove: hints ---

describe("spendMove — hints", () => {
  it("is free in moves and points", () => {
    const next = spendMove(session(), hint, RULES)

    expect(next.movesRemaining).toBe(10)
    expect(next.pointsRemaining).toBe(1000)
    expect(next.hintsUsed).toBe(1)
    expect(next.takenActionIds).toEqual(["nadia"])
  })

  it("can still be used with no moves left", () => {
    const next = spendMove(session({ movesRemaining: 0 }), hint, RULES)

    expect(next.hintsUsed).toBe(1)
  })

  it("stops at the case's hint limit", () => {
    expectDomainError(
      () => spendMove(session({ hintsUsed: 1 }), hint, RULES),
      "NO_HINTS_LEFT",
    )
  })

  it("allows a second hint when the case permits two", () => {
    const second = { ...hint, id: "nadia-2" }
    const next = spendMove(session({ hintsUsed: 1 }), second, {
      hintLimit: 2,
    })

    expect(next.hintsUsed).toBe(2)
  })
})

// --- askQuestion (ARIA) ---

describe("askQuestion", () => {
  it("charges 2 moves and 15% of the pool", () => {
    const next = askQuestion(session())

    expect(next.movesRemaining).toBe(8)
    expect(next.pointsRemaining).toBe(850)
    expect(next.status).toBe("in_progress")
  })

  it("can be asked repeatedly", () => {
    const next = askQuestion(askQuestion(session()))

    expect(next.movesRemaining).toBe(6)
    expect(next.pointsRemaining).toBe(700)
  })

  it("rejects a question with fewer than 2 moves left", () => {
    expectDomainError(
      () => askQuestion(session({ movesRemaining: 1 })),
      "NOT_ENOUGH_MOVES",
    )
  })

  it("rejects a question on an ended attempt", () => {
    expectDomainError(
      () => askQuestion(session({ status: "submitted" })),
      "SESSION_LOCKED",
    )
  })

  it("fails the attempt when the pool hits 0", () => {
    const next = askQuestion(session({ pointsRemaining: 100 }))

    expect(next.pointsRemaining).toBe(0)
    expect(next.status).toBe("failed")
  })
})

// --- revealedSymptoms ---

describe("revealedSymptoms", () => {
  const symptoms = [
    { name: "Dry cough", revealedByActionId: null },
    { name: "Bradycardia", revealedByActionId: "ecg" },
    { name: "Raised potassium", revealedByActionId: "bloods" },
  ]

  it("shows only symptoms known from the start before any action", () => {
    expect(revealedSymptoms(symptoms, []).map((s) => s.name)).toEqual([
      "Dry cough",
    ])
  })

  it("adds symptoms unlocked by actions taken", () => {
    expect(revealedSymptoms(symptoms, ["ecg"]).map((s) => s.name)).toEqual([
      "Dry cough",
      "Bradycardia",
    ])
  })
})
