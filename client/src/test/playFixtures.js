// Author:      Wajid Ali Saleem Chaudhry
// Description: Sample briefing and session for play-view tests, and a
//              mock API that serves them.

import { HttpResponse, http } from "msw"
import { CASE, PROFILE } from "./fixtures.js"
import { apiUrl, server } from "./server.js"

export const BLOODS = {
  id: "a1",
  kind: "investigation",
  label: "Review blood results",
  cost: 1,
}
export const MRI = { id: "a2", kind: "investigation", label: "MRI", cost: 2 }
export const CONSULT = {
  id: "a3",
  kind: "consult",
  label: "Consult Dr. Nadia Chen",
  cost: 0,
}

export const BRIEFING = {
  ...CASE,
  patientName: "George Hargreaves",
  patientAge: 67,
  patientSex: "Male",
  patientOccupation: "Retired teacher",
  history: [{ section: "Presenting complaint", body: "Dry cough." }],
  vitals: [{ label: "HR", value: "48", unit: "bpm" }],
  timeline: [
    { source: "nurse", storyDay: 1, storyTime: "08:30", body: "Admitted." },
  ],
  actions: [BLOODS, MRI, CONSULT],
  symptoms: [{ name: "Cough", isKeySymptom: true }],
}

export const CATEGORIES = [
  { id: "h1", slug: "adverse-drug-reaction", name: "Adverse Drug Reaction" },
  { id: "h2", slug: "infection", name: "Infection" },
]

// A taken action as the session lists it
export const taken = (action, fields = {}) => ({
  ...action,
  resultTitle: `${action.label} result`,
  resultBody: "Potassium 5.9",
  resultMedicalDetail: "Hyperkalaemia",
  spentAt: "2026-10-30T10:05:00Z",
  ...fields,
})

// GET /sessions/{id} body; fields override the open first attempt
export const sessionView = (fields = {}) => ({
  id: "s1",
  caseId: CASE.id,
  attempt: 1,
  status: "in_progress",
  movesRemaining: 10,
  startingPoints: 1000,
  pointsRemaining: 1000,
  revealedAt: null,
  startedAt: "2026-10-30T10:00:00Z",
  completedAt: null,
  difficulty: "medium",
  startingMoves: 10,
  hintLimit: 1,
  hintsUsed: 0,
  actions: [],
  symptoms: [{ name: "Cough", isKeySymptom: true }],
  questions: [],
  notes: [],
  submission: null,
  canRetry: false,
  canReveal: false,
  correctCategory: null,
  ...fields,
})

// Serve the profile, briefing, categories and this session
export function servePlay(session = sessionView()) {
  server.use(
    http.get(apiUrl("/me"), () => HttpResponse.json(PROFILE)),
    http.get(apiUrl(`/cases/${CASE.id}`), () => HttpResponse.json(BRIEFING)),
    http.get(apiUrl("/hypothesis-categories"), () =>
      HttpResponse.json(CATEGORIES),
    ),
    http.get(apiUrl(`/sessions/${session.id}`), () =>
      HttpResponse.json(session),
    ),
  )
}
