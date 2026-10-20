// Author:      Wajid Ali Saleem Chaudhry
// Description: Error replies (S13, S20) — known errors map to stable
//              codes; anything unexpected is a generic 500 that never
//              echoes internals, and is logged without the token.

import express from "express"
import request from "supertest"
import { describe, expect, it, vi } from "vitest"
import { z } from "zod"
import { createApp } from "../src/app.js"
import { DomainError } from "../src/domain/errors.js"
import {
  errorHandler,
  HttpError,
  unknownRoute,
} from "../src/middleware/errors.js"
import { validateBody, validateIdParam } from "../src/middleware/validate.js"

// Tiny app whose routes throw the given errors
function appThrowing(log) {
  const app = express()
  app.use(express.json({ limit: "1kb" }))
  app.get("/domain/:code", (req) => {
    throw new DomainError(req.params.code, "rule broken")
  })
  app.get("/http", () => {
    throw new HttpError(418, "TEAPOT", "short and stout")
  })
  app.get("/crash", () => {
    throw new Error("connection string postgres://secret@db")
  })
  app.post("/echo", validateBody(z.object({ n: z.number() })), (req, res) =>
    res.json(req.body),
  )
  app.get("/things/:id", validateIdParam("Thing"), (_req, res) =>
    res.json({ ok: true }),
  )
  app.use(unknownRoute)
  app.use(errorHandler(log))
  return app
}

describe("errorHandler", () => {
  it.each([
    ["NOT_ENOUGH_MOVES", 409],
    ["SESSION_LOCKED", 409],
    ["FORBIDDEN", 403],
    ["WRONG_CASE", 400],
  ])("maps domain code %s to %i", async (code, status) => {
    const res = await request(appThrowing()).get(`/domain/${code}`)
    expect(res.status).toBe(status)
    expect(res.body).toEqual({ error: { code, message: "rule broken" } })
  })

  it("passes an HttpError's status and code through", async () => {
    const res = await request(appThrowing()).get("/http")
    expect(res.status).toBe(418)
    expect(res.body.error.code).toBe("TEAPOT")
  })

  it("hides unexpected errors and logs without headers", async () => {
    const log = vi.fn()
    const res = await request(appThrowing(log))
      .get("/crash")
      .set("Authorization", "Bearer secret-token")

    expect(res.status).toBe(500)
    expect(res.body).toEqual({
      error: { code: "INTERNAL", message: "Something went wrong" },
    })
    expect(JSON.stringify(res.body)).not.toContain("postgres")
    expect(log).toHaveBeenCalledOnce()
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-token")
  })

  it("answers 400 for malformed JSON and 413 for huge bodies", async () => {
    const app = appThrowing()
    const bad = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send("{not json")
    expect([bad.status, bad.body.error.code]).toEqual([400, "INVALID_JSON"])

    const huge = await request(app)
      .post("/echo")
      .send({ n: 1, pad: "x".repeat(5000) })
    expect([huge.status, huge.body.error.code]).toEqual([413, "BODY_TOO_LARGE"])
  })

  it("answers 404 for unknown routes", async () => {
    const res = await request(appThrowing()).get("/missing")
    expect([res.status, res.body.error.code]).toEqual([404, "NOT_FOUND"])
  })

  it("uses console.error when no logger is given", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await request(appThrowing()).get("/crash")
    expect(res.status).toBe(500)
    expect(spy).toHaveBeenCalledOnce()
    spy.mockRestore()
  })
})

describe("validation", () => {
  it("rejects a body that does not match the schema", async () => {
    const res = await request(appThrowing()).post("/echo").send({ n: "1" })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe("INVALID_INPUT")
    expect(res.body.error.message).toMatch(/^n: /)
  })

  it("strips unknown keys from a valid body", async () => {
    const res = await request(appThrowing())
      .post("/echo")
      .send({ n: 1, role: "admin" })
    expect(res.body).toEqual({ n: 1 })
  })

  it("treats a malformed id as not found", async () => {
    const app = appThrowing()
    const bad = await request(app).get("/things/123")
    expect([bad.status, bad.body.error.message]).toEqual([
      404,
      "Thing not found",
    ])
    const good = await request(app).get(
      "/things/22222222-2222-4222-8222-000000000001",
    )
    expect(good.status).toBe(200)
  })
})

describe("createApp", () => {
  it("serves only /health without a database", async () => {
    const app = createApp()
    expect((await request(app).get("/health")).status).toBe(200)
    expect((await request(app).get("/cases")).status).toBe(404)
  })
})
