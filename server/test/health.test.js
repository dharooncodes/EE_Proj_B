// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the GET /health endpoint.

import request from "supertest"
import { describe, expect, it } from "vitest"

import { createApp } from "../src/app.js"

// --- GET /health ---

describe("GET /health", () => {
  it("responds 200 with status ok", async () => {
    const response = await request(createApp()).get("/health")

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ status: "ok" })
  })

  it("does not advertise Express in the response headers", async () => {
    const response = await request(createApp()).get("/health")

    expect(response.headers["x-powered-by"]).toBeUndefined()
  })
})
