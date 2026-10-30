// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the case status rules behind the case cards
//              and the history table.

import { describe, expect, it } from "vitest"
import {
  actionLabel,
  attemptResult,
  caseStatus,
  latestByCase,
} from "./caseStatus.js"

// An attempt summary as GET /sessions returns it
const attempt = (fields) => ({
  id: "s1",
  caseId: "c1",
  attempt: 1,
  status: "submitted",
  isCorrect: false,
  revealedAt: null,
  canRetry: false,
  ...fields,
})

describe("latestByCase", () => {
  // The highest attempt number wins, whatever the list order
  it("keeps each case's latest attempt", () => {
    const latest = latestByCase([
      attempt({ id: "a", attempt: 1 }),
      attempt({ id: "b", attempt: 2 }),
      attempt({ id: "x", caseId: "c2" }),
    ])
    expect(latest.get("c1").id).toBe("b")
    expect(latest.get("c2").id).toBe("x")
  })
})

describe("caseStatus", () => {
  it.each([
    ["never played", undefined, "New", "start", "Start case"],
    [
      "open attempt",
      attempt({ status: "in_progress", isCorrect: null }),
      "In progress",
      "start",
      "Resume",
    ],
    ["solved", attempt({ isCorrect: true }), "Solved", "review", "Review"],
    [
      "revealed",
      attempt({ revealedAt: "2026-10-30T10:00:00Z" }),
      "Revealed",
      "review",
      "Review",
    ],
    [
      "missed, retry left",
      attempt({ canRetry: true }),
      "Retry available",
      "start",
      "Try again",
    ],
    ["missed, no retry", attempt(), "Not solved", "review", "Review"],
  ])("%s", (_name, latest, label, action, button) => {
    const status = caseStatus(latest)
    expect([status.label, status.action]).toEqual([label, action])
    expect(actionLabel(status)).toBe(button)
  })
})

describe("attemptResult", () => {
  it.each([
    [{ status: "in_progress" }, "In progress"],
    [{ revealedAt: "2026-10-30T10:00:00Z" }, "Revealed"],
    [{ status: "failed", isCorrect: null }, "Out of points"],
    [{ isCorrect: true }, "Correct"],
    [{}, "Incorrect"],
  ])("%o -> %s", (fields, expected) => {
    expect(attemptResult(attempt(fields))).toBe(expected)
  })
})
