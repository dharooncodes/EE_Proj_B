// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the case status rules behind the case cards
//              and the history table.

import { describe, expect, it } from "vitest"
import {
  actionLabel,
  attemptName,
  attemptResult,
  caseStatus,
  latestByCase,
  passesFilter,
  progressByCase,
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

describe("practice runs", () => {
  const solved = attempt({ id: "s1", isCorrect: true, score: 800 })
  const run = attempt({
    id: "p1",
    attempt: 5,
    isPractice: true,
    isCorrect: true,
    score: 0,
  })

  // A practice run is never the latest scored attempt or best score
  it("leaves the case's status alone", () => {
    expect(latestByCase([run, solved]).get("c1").id).toBe("s1")
    const progress = progressByCase([run, solved]).get("c1")
    expect(progress.attempts).toBe(1)
    expect(progress.bestScore).toBe(800)
    expect(progress.openPractice).toBeNull()
  })

  // A running practice run takes over the status and button
  it("shows a running practice run", () => {
    const open = { ...run, status: "in_progress", isCorrect: null }
    const progress = progressByCase([open, solved]).get("c1")
    const status = caseStatus(progress.latest, progress.openPractice)
    expect(status.label).toBe("Practising")
    expect(actionLabel(status)).toBe("Resume practice")
  })

  // History names practice runs apart from scored attempts
  it("names attempts", () => {
    expect(attemptName(solved)).toBe("1")
    expect(attemptName(run)).toBe("Practice 5")
  })
})

describe("case filters", () => {
  // Each filter keeps its statuses; All keeps everything
  it("matches statuses", () => {
    const status = (label) => ({ label })
    expect(passesFilter("all", status("Revealed"))).toBe(true)
    expect(passesFilter("new", status("New"))).toBe(true)
    expect(passesFilter("open", status("Retry available"))).toBe(true)
    expect(passesFilter("open", status("Practising"))).toBe(true)
    expect(passesFilter("solved", status("Solved"))).toBe(true)
    expect(passesFilter("solved", status("Revealed"))).toBe(false)
  })
})
