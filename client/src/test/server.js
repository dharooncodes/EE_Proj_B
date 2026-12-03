// Author:      Wajid Ali Saleem Chaudhry
// Description: Mock Service Worker server standing in for our API in
//              tests; each test adds the handlers it needs, on top of
//              the one read every signed-in page makes.

import { HttpResponse, http } from "msw"
import { setupServer } from "msw/node"

// Full URL of an API path as the client requests it in tests
export const apiUrl = (path) => new URL(`/api${path}`, location.href).href

// The header's account menu shows the score on every signed-in page.
// Kept across resetHandlers; a test that checks the score serves its
// own (servePlayerApi does).
const HEADER_STATS = { totalScore: 0, currentStreak: 0, casesCompleted: 0 }

export const server = setupServer(
  http.get(apiUrl("/me/stats"), () => HttpResponse.json(HEADER_STATS)),
)
