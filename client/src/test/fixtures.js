// Author:      Wajid Ali Saleem Chaudhry
// Description: Sample API responses and a helper that serves them, so
//              page tests read like the data they show.

import { HttpResponse, http } from "msw"
import { apiUrl, server } from "./server.js"

export const PROFILE = {
  id: "u1",
  role: "player",
  organizationId: null,
  organization: null,
  email: "player@example.com",
  displayName: null,
  pronouns: null,
  avatarUpdatedAt: null,
  acceptedTermsAt: "2026-10-30T09:00:00Z",
  ecgEnabled: true,
  font: "classic",
  mfaEnrolled: false,
}

export const NORTHFIELD = { id: "o1", name: "Northfield University" }

// PROFILE with another role, in Northfield unless org is given
export const profileAs = (role, org = NORTHFIELD) => ({
  ...PROFILE,
  role,
  organizationId: org?.id ?? null,
  organization: org,
})

export const STATS = { totalScore: 1080, currentStreak: 2, casesCompleted: 3 }

export const DISCIPLINES = [
  {
    id: "d1",
    slug: "internal-medicine",
    name: "Internal Medicine",
    caseCount: 1,
    solvedCount: 1,
  },
  {
    id: "d2",
    slug: "family-medicine",
    name: "Family Medicine",
    caseCount: 0,
    solvedCount: 0,
  },
  {
    id: "d3",
    slug: "geriatrics",
    name: "Geriatrics",
    caseCount: 2,
    solvedCount: 0,
  },
]

export const CASE = {
  id: "c1",
  title: "The Man Who Couldn't Stop Coughing",
  summary: "Mr. Hargreaves, 67, was admitted this morning.",
  discipline: { slug: "internal-medicine", name: "Internal Medicine" },
  difficulty: "medium",
  visibility: "public",
  startingMoves: 10,
  hintLimit: 1,
}

// One GET /sessions row
export const summary = (fields = {}) => ({
  id: "s1",
  caseId: "c1",
  caseTitle: CASE.title,
  visible: true,
  attempt: 1,
  isPractice: false,
  status: "in_progress",
  movesRemaining: 10,
  pointsRemaining: 1000,
  isCorrect: null,
  score: null,
  revealedAt: null,
  startedAt: "2026-10-30T10:00:00Z",
  completedAt: null,
  canRetry: false,
  canReveal: false,
  canPractice: false,
  ...fields,
})

// Serve the player-page reads; override any of them per test
export function servePlayerApi({
  profile = PROFILE,
  disciplines = DISCIPLINES,
  cases = [CASE],
  sessions = [],
  stats = STATS,
} = {}) {
  server.use(
    http.get(apiUrl("/me"), () => HttpResponse.json(profile)),
    http.get(apiUrl("/me/stats"), () => HttpResponse.json(stats)),
    http.get(apiUrl("/disciplines"), () => HttpResponse.json(disciplines)),
    http.get(apiUrl("/cases"), () => HttpResponse.json(cases)),
    http.get(apiUrl("/sessions"), () => HttpResponse.json(sessions)),
    // Settings and the leaderboard page read the player's choice
    http.get(apiUrl("/me/leaderboard"), () =>
      HttpResponse.json({
        nickname: null,
        listed: false,
        board: "public",
        boardOrgId: null,
        enabled: true,
      }),
    ),
    // Handler pages show a report queue (H5); empty unless a test says
    http.get(apiUrl("/reports"), () =>
      HttpResponse.json({ reports: [], total: 0, page: 1, pageSize: 50 }),
    ),
  )
}
