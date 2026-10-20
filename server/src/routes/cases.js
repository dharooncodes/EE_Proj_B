// Author:      Wajid Ali Saleem Chaudhry
// Description: Read-only case library for players — only published
//              cases they may see (S7), never the answer (S8).

import { Router } from "express"
import {
  findCaseContent,
  findVisibleCase,
  listHypothesisCategories,
  listVisibleCases,
} from "../db/cases.js"
import { notFound } from "../middleware/errors.js"
import { validateIdParam } from "../middleware/validate.js"

// Router for /cases, mounted behind authenticate() + loadUser()
export function casesRouter(pool) {
  const router = Router()

  // Public library plus the player's own org's cases
  router.get("/", async (req, res) => {
    res.json(await listVisibleCases(pool, req.user.organizationId))
  })

  // Briefing: patient, history, vitals, story and the action menu
  router.get("/:id", validateIdParam("Case"), async (req, res) => {
    const found = await findVisibleCase(
      pool,
      req.params.id,
      req.user.organizationId,
    )
    // Another org's case gets the same 404 as a missing one (S7)
    if (!found) throw notFound("Case")
    res.json({ ...found, ...(await findCaseContent(pool, found.id)) })
  })

  return router
}

// Router for /hypothesis-categories — the shared answer options
export function categoriesRouter(pool) {
  const router = Router()

  // Every category a diagnosis can name
  router.get("/", async (_req, res) => {
    res.json(await listHypothesisCategories(pool))
  })

  return router
}
