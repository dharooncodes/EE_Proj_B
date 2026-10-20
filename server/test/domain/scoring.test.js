// Author:      Wajid Ali Saleem Chaudhry
// Description: Unit tests for the points pool and submission scoring.

import { describe, expect, it } from "vitest"

import {
  percentOf,
  scoreSubmission,
  startingPoints,
} from "../../src/domain/scoring.js"
import { expectDomainError } from "./expectDomainError.js"

// A medium case on its first attempt, after 6 moves and 300 points spent
const session = (overrides = {}) => ({
  status: "in_progress",
  startingPoints: 1000,
  pointsRemaining: 700,
  movesRemaining: 4,
  ...overrides,
})

// --- percentOf ---

describe("percentOf", () => {
  it("returns a whole-number share of the points", () => {
    expect(percentOf(1000, 5)).toBe(50)
  })

  it("rounds half up to the nearest point", () => {
    // 5% of a 375-point pool is 18.75
    expect(percentOf(375, 5)).toBe(19)
    expect(percentOf(375, 2)).toBe(8)
  })
})

// --- startingPoints ---

describe("startingPoints", () => {
  it.each([
    ["easy", 500],
    ["medium", 1000],
    ["hard", 1500],
  ])("gives a %s case a %i-point pool", (difficulty, points) => {
    expect(startingPoints(difficulty, 1)).toBe(points)
  })

  it.each([
    [2, 750],
    [3, 500],
  ])("shrinks the pool on attempt %i to %i", (attempt, points) => {
    expect(startingPoints("medium", attempt)).toBe(points)
  })

  it("rejects an unknown difficulty", () => {
    expectDomainError(
      () => startingPoints("impossible", 1),
      "INVALID_DIFFICULTY",
    )
  })

  it("ignores inherited object keys as difficulties", () => {
    expectDomainError(() => startingPoints("toString", 1), "INVALID_DIFFICULTY")
  })

  it.each([0, 4, 1.5])("rejects attempt %s", (attempt) => {
    expectDomainError(
      () => startingPoints("medium", attempt),
      "INVALID_ATTEMPT",
    )
  })
})

// --- scoreSubmission ---

describe("scoreSubmission", () => {
  it("scores 0 for a wrong answer, whatever the confidence", () => {
    for (const confidence of ["unsure", "reasonably_confident", "certain"]) {
      expect(scoreSubmission(session(), { isCorrect: false, confidence })).toBe(
        0,
      )
    }
  })

  it("pays the remaining pool plus 2% of the pool per move left", () => {
    // 700 + 4 moves * 20
    expect(
      scoreSubmission(session(), {
        isCorrect: true,
        confidence: "reasonably_confident",
      }),
    ).toBe(780)
  })

  it.each([
    ["unsure", 624],
    ["certain", 936],
  ])("scales a correct answer for %s confidence", (confidence, score) => {
    expect(scoreSubmission(session(), { isCorrect: true, confidence })).toBe(
      score,
    )
  })

  it("adds no move bonus when no moves are left", () => {
    expect(
      scoreSubmission(session({ movesRemaining: 0 }), {
        isCorrect: true,
        confidence: "reasonably_confident",
      }),
    ).toBe(700)
  })

  it("bases the move bonus on the attempt's own pool", () => {
    // Retry at 75%: 2% of 750 = 15 per move
    const retry = session({ startingPoints: 750, pointsRemaining: 600 })

    expect(
      scoreSubmission(retry, {
        isCorrect: true,
        confidence: "reasonably_confident",
      }),
    ).toBe(660)
  })

  it("rejects an unknown confidence level even for a wrong answer", () => {
    expectDomainError(
      () =>
        scoreSubmission(session(), { isCorrect: false, confidence: "very" }),
      "INVALID_CONFIDENCE",
    )
  })

  it.each(["submitted", "failed"])(
    "refuses to score a %s attempt",
    (status) => {
      expectDomainError(
        () =>
          scoreSubmission(session({ status }), {
            isCorrect: true,
            confidence: "certain",
          }),
        "SESSION_LOCKED",
      )
    },
  )
})
