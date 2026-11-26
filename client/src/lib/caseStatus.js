// Author:      Wajid Ali Saleem Chaudhry
// Description: Where a player stands on each case, from their
//              attempts (GET /sessions) — drives the case card chips,
//              the case filters and the replay button. Practice runs
//              (zero-point replays) never change a case's status.

// Per case: { latest, attempts, bestScore, canPractice, openPractice }
// — latest/attempts/bestScore count scored attempts only; bestScore
// is null if never solved; openPractice is a running practice run
export function progressByCase(sessions = []) {
  const progress = new Map()
  for (const [caseId, latest] of latestByCase(sessions)) {
    const scores = sessions
      .filter((s) => s.caseId === caseId && s.isCorrect && !s.isPractice)
      .map((s) => s.score)
    const openPractice = sessions.find(
      (s) => s.caseId === caseId && s.isPractice && s.status === "in_progress",
    )
    progress.set(caseId, {
      latest,
      attempts: latest.attempt,
      bestScore: scores.length ? Math.max(...scores) : null,
      canPractice: latest.canPractice,
      openPractice: openPractice ?? null,
    })
  }
  return progress
}

// Each case's latest scored attempt, keyed by case id
export function latestByCase(sessions = []) {
  const latest = new Map()
  for (const session of sessions) {
    if (session.isPractice) continue
    const seen = latest.get(session.caseId)
    if (!seen || session.attempt > seen.attempt) {
      latest.set(session.caseId, session)
    }
  }
  return latest
}

// { label, tone, action } for a case given its latest scored attempt
// and any running practice run. action "start" = POST /sessions
// (start, resume or retry); "review" = open that attempt to see how
// it ended.
export function caseStatus(latest, openPractice = null) {
  if (openPractice) {
    return { label: "Practising", tone: "accent2", action: "start" }
  }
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
    return { label: "Retry available", tone: "strong", action: "start" }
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
    Practising: "Resume practice",
  }[status.label]
}

// Case filters on the case list, by status label
export const CASE_FILTERS = [
  { id: "all", label: "All", labels: null },
  { id: "new", label: "New", labels: ["New"] },
  {
    id: "open",
    label: "In progress",
    labels: ["In progress", "Retry available", "Practising"],
  },
  { id: "solved", label: "Solved", labels: ["Solved"] },
]

// True if a case with this status passes the filter
export const passesFilter = (filterId, status) => {
  const filter = CASE_FILTERS.find((f) => f.id === filterId)
  return !filter?.labels || filter.labels.includes(status.label)
}

// "2" for a scored attempt, "Practice 1" for a replay
export const attemptName = (session) =>
  session.isPractice ? `Practice ${session.attempt}` : `${session.attempt}`

// How one attempt ended, in words
export function attemptResult(session) {
  if (session.status === "in_progress") return "In progress"
  if (session.revealedAt) return "Revealed"
  if (session.status === "failed") return "Out of points"
  return session.isCorrect ? "Correct" : "Incorrect"
}
