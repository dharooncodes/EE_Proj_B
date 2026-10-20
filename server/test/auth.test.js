// Author:      Wajid Ali Saleem Chaudhry
// Description: Token checks (S2) — only a genuine, unexpired Supabase
//              token for this API gets past authenticate().

import { generateKeyPair, SignJWT } from "jose"
import request from "supertest"
import { beforeAll, describe, expect, it } from "vitest"
import { createApp } from "../src/app.js"
import { createTestIssuer } from "./helpers/tokens.js"

const USER_ID = "11111111-1111-4111-8111-000000000003"

let issuer
let app

// Pool stand-in: no profile exists, so an authenticated request to a
// profile route ends in 403 rather than touching a database
const noProfilePool = { query: async () => ({ rows: [], rowCount: 0 }) }

beforeAll(async () => {
  issuer = await createTestIssuer()
  app = createApp({
    pool: noProfilePool,
    verifyToken: issuer.verifyToken,
  })
})

// Status and error code for GET /cases with this Authorization header
async function callWith(authorization) {
  const req = request(app).get("/cases")
  if (authorization !== undefined) req.set("Authorization", authorization)
  const res = await req
  return [res.status, res.body.error?.code]
}

describe("verifyToken", () => {
  it("returns only the user id from a valid token", async () => {
    const token = await issuer.sign(USER_ID, {
      claims: { user_metadata: { role: "admin" } },
    })
    await expect(issuer.verifyToken(token)).resolves.toEqual({
      userId: USER_ID,
    })
  })

  it.each([
    ["expired", { claims: { exp: Math.floor(Date.now() / 1000) - 60 } }],
    ["wrong issuer", { claims: { iss: "https://evil.example/auth/v1" } }],
    ["wrong audience", { claims: { aud: "anon" } }],
    ["anonymous user", { claims: { is_anonymous: true } }],
    ["no subject", { claims: { sub: undefined } }],
  ])("rejects a token with %s", async (_label, options) => {
    const token = await issuer.sign(USER_ID, options)
    await expect(issuer.verifyToken(token)).rejects.toThrow()
  })

  it("rejects a token signed by another key", async () => {
    const { privateKey } = await generateKeyPair("ES256")
    const token = await issuer.sign(USER_ID, { key: privateKey })
    await expect(issuer.verifyToken(token)).rejects.toThrow()
  })

  it("rejects HS256 and unsigned tokens", async () => {
    const hs256 = await new SignJWT({ sub: USER_ID })
      .setProtectedHeader({ alg: "HS256", kid: "test" })
      .sign(new TextEncoder().encode("a-guessable-shared-secret"))
    const payload = Buffer.from(JSON.stringify({ sub: USER_ID }))
    const unsigned = `eyJhbGciOiJub25lIn0.${payload.toString("base64url")}.`

    await expect(issuer.verifyToken(hs256)).rejects.toThrow()
    await expect(issuer.verifyToken(unsigned)).rejects.toThrow()
  })
})

describe("authenticate", () => {
  it("answers 401 without a bearer token", async () => {
    expect(await callWith(undefined)).toEqual([401, "UNAUTHENTICATED"])
    expect(await callWith("Basic dXNlcjpwYXNz")).toEqual([
      401,
      "UNAUTHENTICATED",
    ])
  })

  it("answers 401 for a bad token", async () => {
    expect(await callWith("Bearer not.a.token")).toEqual([
      401,
      "UNAUTHENTICATED",
    ])
  })

  it("lets a valid token through to the profile check", async () => {
    expect(await callWith(await issuer.bearer(USER_ID))).toEqual([
      403,
      "PROFILE_REQUIRED",
    ])
  })

  it("accepts the scheme name in any case", async () => {
    const token = await issuer.sign(USER_ID)
    expect(await callWith(`bearer ${token}`)).toEqual([403, "PROFILE_REQUIRED"])
  })

  it("protects unknown routes too", async () => {
    const res = await request(app).get("/nope")
    expect(res.status).toBe(401)
  })
})
