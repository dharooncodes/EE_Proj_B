// Author:      Wajid Ali Saleem Chaudhry
// Description: Where a player stands on each case, from their
//              attempts (GET /sessions) — drives the case card chips.

// Per case: { latest, attempts, bestScore } — bestScore is the top
// score of a correct attempt, or null if never solved
export function progressByCase(sessions = []) {
  const progress = new Map()
  for (const [caseId, latest] of latestByCase(sessions)) {
    const scores = sessions
      .filter((s) => s.caseId === caseId && s.isCorrect)
      .map((s) => s.score)
    progress.set(caseId, {
      latest,
      attempts: latest.attempt,
      bestScore: scores.length ? Math.max(...scores) : null,
    })
  }
  return progress
}

// Each case's latest attempt, keyed by case id
export function latestByCase(sessions = []) {
  const latest = new Map()
  for (const session of sessions) {
    const seen = latest.get(session.caseId)
    if (!seen || session.attempt > seen.attempt) {
      latest.set(session.caseId, session)
    }
  }
  return latest
}

// { label, tone, action } for a case given its latest attempt.
// action "start" = POST /sessions (start, resume or retry);
// "review" = open that attempt to see how it ended.
export function caseStatus(latest) {
  if (!latest) return { label: "New", tone: "muted", action: "start" }
  if (latest.status === "in_progress") {
    return { label: "In progress", tone: "accent", action: "start" }
  }
  if (latest.revealedAt) {
    return { label: "Revealed", tone: "muted", action: "review" }
  }
  if (latest.isCorrect) {
    return { label: "Solved", tone: "accent", action: "review" }
  }
  if (latest.canRetry) {
    return { label: "Retry available", tone: "accent-2", action: "start" }
  }
  return { label: "Not solved", tone: "danger", action: "review" }
}

// Button text for a case card's action
export function actionLabel(status) {
  if (status.action === "review") return "Review"
  return {
    New: "Start case",
    "In progress": "Resume",
    "Retry available": "Try again",
  }[status.label]
}

// How one attempt ended, in words
export function attemptResult(session) {
  if (session.status === "in_progress") return "In progress"
  if (session.revealedAt) return "Revealed"
  if (session.status === "failed") return "Out of points"
  return session.isCorrect ? "Correct" : "Incorrect"
}
