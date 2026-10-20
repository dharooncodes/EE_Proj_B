// Author:      Wajid Ali Saleem Chaudhry
// Description: /me — the caller's profile and stats. POST /me is the
//              only route usable before a profile exists.

import { Router } from "express"
import { z } from "zod"
import { createPlayer, findStats, findUser } from "../db/users.js"
import { loadUser } from "../middleware/auth.js"
import { HttpError } from "../middleware/errors.js"
import { validateBody } from "../middleware/validate.js"

// Terms must be explicitly accepted (S22). Anything else sent, such as
// a role or an org, is stripped and ignored (S4).
const createProfileSchema = z.object({ acceptedTerms: z.literal(true) })

// Postgres code when the token's user no longer exists in auth.users
const FOREIGN_KEY_VIOLATION = "23503"

// Router for /me, mounted behind authenticate()
export function meRouter(pool) {
  const router = Router()

  // Create the caller's player profile on first login; repeat calls
  // return the existing profile unchanged
  router.post("/", validateBody(createProfileSchema), async (req, res) => {
    let created
    try {
      created = await createPlayer(pool, req.auth.userId)
    } catch (error) {
      if (error.code !== FOREIGN_KEY_VIOLATION) throw error
      throw new HttpError(401, "UNAUTHENTICATED", "Account not found")
    }
    const user = await findUser(pool, req.auth.userId)
    res.status(created ? 201 : 200).json(user)
  })

  router.use(loadUser(pool))

  // The caller's role and org, read from our table (S3)
  router.get("/", (req, res) => {
    res.json(req.user)
  })

  // Total score, streak and completed cases
  router.get("/stats", async (req, res) => {
    res.json(await findStats(pool, req.user.id))
  })

  return router
}
