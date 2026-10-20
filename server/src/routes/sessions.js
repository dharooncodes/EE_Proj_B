// Author:      Wajid Ali Saleem Chaudhry
// Description: /sessions — playing a case. Every route acts only on
//              the caller's own sessions (S6); moves and scores are
//              decided on the server (S10, S11).

import { Router } from "express"
import { z } from "zod"
import { insertOwnNote } from "../db/sessions.js"
import { notFound } from "../middleware/errors.js"
import { validateBody, validateIdParam } from "../middleware/validate.js"
import {
  askAria,
  describeSession,
  reveal,
  startOrResume,
  submitDiagnosis,
  takeAction,
} from "../services/play.js"

// Lower-cased so ids compare equal to the ones Postgres returns
const id = z.uuid().transform((value) => value.toLowerCase())

// Free text, trimmed, within the database's length limits
const text = (max) => z.string().trim().min(1).max(max)

const startSchema = z.object({ caseId: id })
const actionSchema = z.object({ actionId: id })
const questionSchema = z.object({ body: text(500) })
const noteSchema = z.object({ body: text(5000) })
// No score or correctness field: the server works those out (S10)
const submissionSchema = z.object({
  hypothesisCategoryId: id,
  confidence: z.enum(["unsure", "reasonably_confident", "certain"]),
})

// Router for /sessions, mounted behind authenticate() + loadUser()
export function sessionsRouter(pool) {
  const router = Router()
  const ownId = validateIdParam("Session")

  // Start or resume an attempt at a case (201 new, 200 resumed)
  router.post("/", validateBody(startSchema), async (req, res) => {
    const { sessionId, created } = await startOrResume(
      pool,
      req.user,
      req.body.caseId,
    )
    const session = await describeSession(pool, sessionId, req.user.id)
    res.status(created ? 201 : 200).json(session)
  })

  // Current state of one of the caller's attempts
  router.get("/:id", ownId, async (req, res) => {
    res.json(await describeSession(pool, req.params.id, req.user.id))
  })

  // Spend a move (or a free hint); the reply includes its result
  router.post(
    "/:id/actions",
    ownId,
    validateBody(actionSchema),
    async (req, res) => {
      await takeAction(pool, req.user, req.params.id, req.body.actionId)
      res.json(await describeSession(pool, req.params.id, req.user.id))
    },
  )

  // Ask ARIA (stub) — costs moves and points like any question
  router.post(
    "/:id/questions",
    ownId,
    validateBody(questionSchema),
    async (req, res) => {
      const question = await askAria(
        pool,
        req.user,
        req.params.id,
        req.body.body,
      )
      const session = await describeSession(pool, req.params.id, req.user.id)
      res.status(201).json({ question, session })
    },
  )

  // Private working notes; allowed at any time, even after the end
  router.post(
    "/:id/notes",
    ownId,
    validateBody(noteSchema),
    async (req, res) => {
      const note = await insertOwnNote(
        pool,
        req.params.id,
        req.user.id,
        req.body.body,
      )
      if (!note) throw notFound("Session")
      res.status(201).json(note)
    },
  )

  // Submit the diagnosis; ends the attempt and stores its score
  router.post(
    "/:id/submission",
    ownId,
    validateBody(submissionSchema),
    async (req, res) => {
      const result = await submitDiagnosis(
        pool,
        req.user,
        req.params.id,
        req.body,
      )
      const session = await describeSession(pool, req.params.id, req.user.id)
      res.status(201).json({ ...result, session })
    },
  )

  // Give up and see the answer; finishes the case for this player
  router.post("/:id/reveal", ownId, async (req, res) => {
    await reveal(pool, req.user, req.params.id)
    res.json(await describeSession(pool, req.params.id, req.user.id))
  })

  return router
}
