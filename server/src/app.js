// Author:      Wajid Ali Saleem Chaudhry
// Description: Builds the Express app (middleware + routes). Kept
//              separate from server.js so tests can use it directly.

import express from "express"
import { authenticate, loadUser } from "./middleware/auth.js"
import { errorHandler, unknownRoute } from "./middleware/errors.js"
import { casesRouter, categoriesRouter } from "./routes/cases.js"
import { meRouter } from "./routes/me.js"
import { sessionsRouter } from "./routes/sessions.js"

// --- App ---

// Build the app. pool and verifyToken are injected so tests can use
// their own; without them only /health is served (Phase 0 tests).
export function createApp({ pool, verifyToken, log } = {}) {
  const app = express()

  // Hide the "X-Powered-By: Express" header so we don't advertise the
  // framework (more headers come with helmet in Phase 6, S16)
  app.disable("x-powered-by")

  // Parse JSON bodies; the size cap rejects oversized payloads (S13)
  app.use(express.json({ limit: "100kb" }))

  // Liveness check for CI, hosting and monitoring — no DB access
  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" })
  })

  if (pool && verifyToken) {
    // Every route below needs a valid token (S2)
    app.use(authenticate(verifyToken))
    app.use("/me", meRouter(pool))

    // ...and a profile, whose role/org come from our table (S3)
    const player = loadUser(pool)
    app.use("/cases", player, casesRouter(pool))
    app.use("/hypothesis-categories", player, categoriesRouter(pool))
    app.use("/sessions", player, sessionsRouter(pool))
  }

  app.use(unknownRoute)
  app.use(errorHandler(log))
  return app
}
