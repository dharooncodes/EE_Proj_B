// Author:      Wajid Ali Saleem Chaudhry
// Description: Builds the Express app (middleware + routes). Kept
//              separate from server.js so tests can use it directly.

import express from "express"

// --- App ---

// Build and return the configured Express app without starting it
export function createApp() {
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

  return app
}
