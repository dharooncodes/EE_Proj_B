// Author:      Wajid Ali Saleem Chaudhry
// Description: Player API integration tests against the local Supabase
//              stack — profiles, case visibility (S7), own-sessions-
//              only (S6), no answer leaks (S8), server-side scoring and
//              row locking under concurrent requests (S10, S11).

import { execSync } from "node:child_process"
import pg from "pg"
import request from "supertest"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp } from "../src/app.js"
import { createTokenVerifier } from "../src/auth/verifyToken.js"
import { loadConfig } from "../src/config.js"
import { createPool } from "../src/db/pool.js"
import { ARIA_STUB_ANSWER } from "../src/services/play.js"
import { createTestIssuer } from "../test/helpers/tokens.js"

// --- Connections ---

const LOCAL_DB = "127.0.0.1:54322/postgres"
const ADMIN_URL =
  process.env.TEST_ADMIN_DATABASE_URL ??
  `postgresql://postgres:postgres@${LOCAL_DB}` // gitleaks:allow
const API_URL =
  process.env.TEST_API_DATABASE_URL ??
  `postgresql://api_server:api-local-dev@${LOCAL_DB}` // gitleaks:allow
const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321"

// --- Fixtures ---

// Seed content (supabase/seed.sql)
const NORTHFIELD_ORG_ID = "00000000-0000-4000-8000-000000000002"
const SEED_PLAYER_ID = "11111111-1111-4111-8111-000000000003"
const PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001" // medium
const ORG_CASE_ID = "22222222-2222-4222-8222-000000000002" // Northfield
const BLOODS_ID = "33333333-3333-4333-8333-000000000001"
const ECG_ID = "33333333-3333-4333-8333-000000000003"
const HINT_ID = "33333333-3333-4333-8333-000000000006"
const ORG_CASE_ACTION_ID = "33333333-3333-4333-8333-000000000011"

// Accounts created for this file only, so it never touches seed rows
const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001" // player, no org
const BOB = "aaaaaaaa-aaaa-4aaa-8aaa-000000000002" // player, no org
const STUDENT = "aaaaaaaa-aaaa-4aaa-8aaa-000000000003" // Northfield
const NEWCOMER = "aaaaaaaa-aaaa-4aaa-8aaa-000000000004" // no profile
const TEST_USERS = [ALICE, BOB, STUDENT, NEWCOMER]

let admin
let pool
let issuer
let app
let categories // slug -> id

// --- Setup ---

// Remove this file's accounts; cascades to profiles and sessions
async function removeTestUsers() {
  await admin.query(`delete from auth.users where id = any($1::uuid[])`, [
    TEST_USERS,
  ])
}

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  pool = createPool(API_URL)
  issuer = await createTestIssuer()
  app = createApp({ pool, verifyToken: issuer.verifyToken, log: () => {} })

  await removeTestUsers()
  await admin.query(
    `insert into auth.users (id, aud, role, email)
     select id, 'authenticated', 'authenticated',
            'api-test-' || ord || '@example.com'
       from unnest($1::uuid[]) with ordinality as u (id, ord)`,
    [TEST_USERS],
  )
  await admin.query(
    `insert into users (id, organization_id, role, accepted_terms_at)
     values ($1, null, 'player', now()), ($2, null, 'player', now()),
            ($3, $4, 'player', now())`,
    [ALICE, BOB, STUDENT, NORTHFIELD_ORG_ID],
  )
  const { rows } = await admin.query(
    `select slug, id from hypothesis_categories`,
  )
  categories = Object.fromEntries(rows.map((row) => [row.slug, row.id]))
})

afterAll(async () => {
  await removeTestUsers()
  await Promise.all([admin?.end(), pool?.end()])
})

// Each test starts with no attempts on record
beforeEach(async () => {
  await admin.query(
    `delete from player_sessions where user_id = any($1::uuid[])`,
    [TEST_USERS],
  )
})

// --- Helpers ---

// Requests as userId, each with a freshly signed token:
// as(ALICE).get("/cases"), as(ALICE).post("/sessions", { caseId })
function as(userId) {
  // Sign first: awaiting a supertest request would send it early
  const call = async (method, path, body) => {
    const token = await issuer.bearer(userId)
    const req = request(app)[method](path).set("Authorization", token)
    return body === undefined ? req : req.send(body)
  }
  return {
    get: (path) => call("get", path),
    post: (path, body) => call("post", path, body),
  }
}

// Start (or resume) userId's attempt at a case; returns the session
async function start(userId, caseId = PUBLIC_CASE_ID) {
  const res = await as(userId).post("/sessions", { caseId })
  expect([200, 201]).toContain(res.status)
  return res.body
}

// Submit a diagnosis by category slug
function submit(userId, sessionId, slug, confidence) {
  return as(userId).post(`/sessions/${sessionId}/submission`, {
    hypothesisCategoryId: categories[slug],
    confidence,
  })
}

// --- Profiles (S3, S4) ---

describe("profiles", () => {
  it("needs a profile before playing", async () => {
    const res = await as(NEWCOMER).get("/cases")
    expect([res.status, res.body.error.code]).toEqual([403, "PROFILE_REQUIRED"])
  })

  it("creates a player with no org, whatever the body asks", async () => {
    const res = await as(NEWCOMER).post("/me", {
      acceptedTerms: true,
      role: "admin",
      organizationId: NORTHFIELD_ORG_ID,
    })
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({
      id: NEWCOMER,
      role: "player",
      organizationId: null,
    })
    expect(res.body.acceptedTermsAt).toBeTruthy()

    const again = await as(NEWCOMER).post("/me", { acceptedTerms: true })
    expect(again.status).toBe(200)
    expect((await as(NEWCOMER).get("/me")).body.role).toBe("player")

    await admin.query(`delete from users where id = $1`, [NEWCOMER])
  })

  it("requires the terms to be accepted", async () => {
    const res = await as(NEWCOMER).post("/me", { acceptedTerms: false })
    expect([res.status, res.body.error.code]).toEqual([400, "INVALID_INPUT"])
  })

  it("refuses a token for an account that no longer exists", async () => {
    const ghost = "aaaaaaaa-aaaa-4aaa-8aaa-0000000000ff"
    const res = await as(ghost).post("/me", { acceptedTerms: true })
    expect(res.status).toBe(401)
  })

  it("reads the role from our table, not the token", async () => {
    const token = await issuer.bearer(ALICE, {
      claims: { user_metadata: { role: "admin" }, app_metadata: {} },
    })
    const res = await request(app).get("/me").set("Authorization", token)
    expect(res.body.role).toBe("player")
  })
})

// --- Case visibility (S7) and answer secrecy (S8) ---

describe("case library", () => {
  it("shows outsiders only the public library", async () => {
    const res = await as(ALICE).get("/cases")
    expect(res.body.map((c) => c.id)).toEqual([PUBLIC_CASE_ID])
  })

  it("adds the player's own org's cases", async () => {
    const res = await as(STUDENT).get("/cases")
    expect(res.body.map((c) => c.id).sort()).toEqual(
      [PUBLIC_CASE_ID, ORG_CASE_ID].sort(),
    )
  })

  it("hides another org's case behind a 404 everywhere", async () => {
    const missing = "22222222-2222-4222-8222-0000000000ff"
    const hidden = await as(ALICE).get(`/cases/${ORG_CASE_ID}`)
    const absent = await as(ALICE).get(`/cases/${missing}`)
    expect(hidden.status).toBe(404)
    expect(hidden.body).toEqual(absent.body)

    const play = await as(ALICE).post("/sessions", { caseId: ORG_CASE_ID })
    expect(play.status).toBe(404)
  })

  it("lets an org's student open and play its case", async () => {
    expect((await as(STUDENT).get(`/cases/${ORG_CASE_ID}`)).status).toBe(200)
    const session = await start(STUDENT, ORG_CASE_ID)
    expect(session.startingPoints).toBe(500) // easy
  })

  it("briefs without the answer or any locked result", async () => {
    const res = await as(ALICE).get(`/cases/${PUBLIC_CASE_ID}`)
    const body = JSON.stringify(res.body)
    expect(res.status).toBe(200)
    expect(res.body.actions).toHaveLength(6)
    expect(res.body.actions[0]).toEqual({
      id: BLOODS_ID,
      kind: "investigation",
      label: "Review blood results",
      cost: 1,
    })
    expect(body).not.toContain(categories["adverse-drug-reaction"])
    expect(body).not.toContain("correctCategory")
    expect(body).not.toContain("Potassium 5.9")
    expect(res.body.symptoms.map((s) => s.name)).not.toContain(
      "Bradycardia (HR 48)",
    )
  })

  it("lists the answer options", async () => {
    const res = await as(ALICE).get("/hypothesis-categories")
    expect(res.body).toHaveLength(8)
  })
})

// --- Own sessions only (S6) ---

describe("session ownership", () => {
  it("hides one player's session from another", async () => {
    const session = await start(ALICE)
    const path = `/sessions/${session.id}`
    const missing = await as(BOB).get(
      "/sessions/aaaaaaaa-aaaa-4aaa-8aaa-0000000000ee",
    )

    const read = await as(BOB).get(path)
    expect(read.status).toBe(404)
    expect(read.body).toEqual(missing.body)

    const writes = await Promise.all([
      as(BOB).post(`${path}/actions`, { actionId: ECG_ID }),
      as(BOB).post(`${path}/questions`, { body: "Fever?" }),
      as(BOB).post(`${path}/notes`, { body: "mine now" }),
      submit(BOB, session.id, "adverse-drug-reaction", "certain"),
      as(BOB).post(`${path}/reveal`),
    ])
    expect(writes.map((res) => res.status)).toEqual([404, 404, 404, 404, 404])

    // Nothing Bob tried changed Alice's attempt
    const after = (await as(ALICE).get(path)).body
    expect(after).toMatchObject({
      movesRemaining: 10,
      pointsRemaining: 1000,
      status: "in_progress",
      actions: [],
      questions: [],
      notes: [],
      submission: null,
    })
  })

  it("stops play when the case is no longer visible", async () => {
    const session = await start(STUDENT, ORG_CASE_ID)
    const path = `/sessions/${session.id}`
    // The student leaves Northfield mid-attempt
    await admin.query(`update users set organization_id = null where id = $1`, [
      STUDENT,
    ])
    try {
      const writes = await Promise.all([
        as(STUDENT).post(`${path}/actions`, { actionId: ORG_CASE_ACTION_ID }),
        as(STUDENT).post(`${path}/questions`, { body: "Still here?" }),
        submit(STUDENT, session.id, "infection", "certain"),
      ])
      expect(writes.map((res) => res.status)).toEqual([404, 404, 404])
      // Their own history stays readable
      expect((await as(STUDENT).get(path)).status).toBe(200)
    } finally {
      await admin.query(`update users set organization_id = $2 where id = $1`, [
        STUDENT,
        NORTHFIELD_ORG_ID,
      ])
    }
  })

  it("treats a malformed session id as not found", async () => {
    expect((await as(ALICE).get("/sessions/not-a-uuid")).status).toBe(404)
  })
})

// --- Playing a case (S8, S10, S11) ---

describe("playing", () => {
  it("resumes the open attempt instead of starting another", async () => {
    const first = await as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID })
    const second = await as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID })
    expect([first.status, second.status]).toEqual([201, 200])
    expect(second.body.id).toBe(first.body.id)
    expect(first.body).toMatchObject({
      attempt: 1,
      movesRemaining: 10,
      startingPoints: 1000,
      pointsRemaining: 1000,
      hintLimit: 1,
      hintsUsed: 0,
      canRetry: false,
      canReveal: false,
      correctCategory: null,
    })
  })

  it("spends moves, unlocks results and ignores client numbers", async () => {
    const session = await start(ALICE)
    const res = await as(ALICE).post(`/sessions/${session.id}/actions`, {
      actionId: ECG_ID,
      movesRemaining: 99,
      pointsRemaining: 1,
    })

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ movesRemaining: 9, pointsRemaining: 950 })
    expect(res.body.actions[0].resultBody).toMatch(/Bradycardia/)
    expect(res.body.symptoms.map((s) => s.name)).toContain(
      "Bradycardia (HR 48)",
    )
    expect(JSON.stringify(res.body)).not.toContain("Potassium 5.9")

    const again = await as(ALICE).post(`/sessions/${session.id}/actions`, {
      actionId: ECG_ID,
    })
    expect([again.status, again.body.error.code]).toEqual([
      409,
      "ALREADY_TAKEN",
    ])
  })

  it("gives a free hint", async () => {
    const session = await start(ALICE)
    const res = await as(ALICE).post(`/sessions/${session.id}/actions`, {
      actionId: HINT_ID,
    })
    expect(res.body).toMatchObject({
      movesRemaining: 10,
      pointsRemaining: 1000,
      hintsUsed: 1,
    })
  })

  it("refuses an action from another case", async () => {
    const session = await start(STUDENT)
    const res = await as(STUDENT).post(`/sessions/${session.id}/actions`, {
      actionId: ORG_CASE_ACTION_ID,
    })
    expect(res.status).toBe(404)
  })

  it("charges ARIA questions and answers with the stub", async () => {
    const session = await start(ALICE)
    const res = await as(ALICE).post(`/sessions/${session.id}/questions`, {
      body: "  Is he on an ACE inhibitor?  ",
    })
    expect(res.status).toBe(201)
    expect(res.body.question).toMatchObject({
      body: "Is he on an ACE inhibitor?",
      answer: ARIA_STUB_ANSWER,
    })
    expect(res.body.session).toMatchObject({
      movesRemaining: 8,
      pointsRemaining: 850,
    })
  })

  it("keeps private notes", async () => {
    const session = await start(ALICE)
    const res = await as(ALICE).post(`/sessions/${session.id}/notes`, {
      body: "Timeline: cough began with new tablets",
    })
    expect(res.status).toBe(201)
    const view = (await as(ALICE).get(`/sessions/${session.id}`)).body
    expect(view.notes.map((n) => n.body)).toEqual([
      "Timeline: cough began with new tablets",
    ])

    const empty = await as(ALICE).post(`/sessions/${session.id}/notes`, {
      body: "   ",
    })
    expect(empty.status).toBe(400)
  })

  it("scores a correct diagnosis on the server", async () => {
    const session = await start(ALICE)
    await as(ALICE).post(`/sessions/${session.id}/actions`, {
      actionId: ECG_ID,
    })
    const res = await as(ALICE).post(`/sessions/${session.id}/submission`, {
      hypothesisCategoryId: categories["adverse-drug-reaction"],
      confidence: "reasonably_confident",
      score: 999999,
      isCorrect: true,
    })

    // 950 left + 9 moves x 20 (2% of 1000), x1 confidence
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ isCorrect: true, score: 1130 })
    expect(res.body.session).toMatchObject({
      status: "submitted",
      canRetry: false,
      canReveal: false,
      correctCategory: { slug: "adverse-drug-reaction" },
    })
    expect(res.body.session.completedAt).toBeTruthy()

    const stats = (await as(ALICE).get("/me/stats")).body
    expect(stats).toEqual({
      totalScore: 1130,
      currentStreak: 1,
      casesCompleted: 1,
    })

    const replay = await as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID })
    expect([replay.status, replay.body.error.code]).toEqual([
      409,
      "CASE_SOLVED",
    ])
  })

  it("locks the attempt once submitted", async () => {
    const session = await start(ALICE)
    await submit(ALICE, session.id, "infection", "unsure")
    const path = `/sessions/${session.id}`
    const after = await Promise.all([
      submit(ALICE, session.id, "adverse-drug-reaction", "certain"),
      as(ALICE).post(`${path}/actions`, { actionId: ECG_ID }),
      as(ALICE).post(`${path}/questions`, { body: "Too late?" }),
    ])
    expect(after.map((res) => res.body.error.code)).toEqual([
      "SESSION_LOCKED",
      "SESSION_LOCKED",
      "SESSION_LOCKED",
    ])
  })

  it("keeps the answer secret after a miss, then retries at 75%", async () => {
    const first = await start(ALICE)
    const miss = await submit(ALICE, first.id, "infection", "unsure")
    expect(miss.body).toMatchObject({ isCorrect: false, score: 0 })
    expect(miss.body.session).toMatchObject({
      canRetry: true,
      canReveal: true,
      correctCategory: null,
    })
    expect(JSON.stringify(miss.body)).not.toContain(
      categories["adverse-drug-reaction"],
    )

    const retry = await start(ALICE)
    expect(retry).toMatchObject({
      attempt: 2,
      movesRemaining: 10,
      startingPoints: 750,
      actions: [],
    })
    // The old attempt is no longer the one to retry or reveal from
    const old = (await as(ALICE).get(`/sessions/${first.id}`)).body
    expect([old.canRetry, old.canReveal]).toEqual([false, false])

    // (750 + 10 moves x 15) x 1.2 for "certain"
    const hit = await submit(
      ALICE,
      retry.id,
      "adverse-drug-reaction",
      "certain",
    )
    expect(hit.body.score).toBe(1080)
  })

  it("burns a retry on a confident miss", async () => {
    const first = await start(ALICE)
    await submit(ALICE, first.id, "infection", "certain")
    const third = await start(ALICE)
    expect(third).toMatchObject({ attempt: 3, startingPoints: 500 })
    await submit(ALICE, third.id, "infection", "unsure")

    const none = await as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID })
    expect([none.status, none.body.error.code]).toEqual([
      409,
      "NO_ATTEMPTS_LEFT",
    ])
  })

  it("reveals the answer only after an attempt has ended", async () => {
    const session = await start(ALICE)
    const early = await as(ALICE).post(`/sessions/${session.id}/reveal`)
    expect([early.status, early.body.error.code]).toEqual([
      409,
      "ATTEMPT_IN_PROGRESS",
    ])

    await submit(ALICE, session.id, "infection", "unsure")
    const res = await as(ALICE).post(`/sessions/${session.id}/reveal`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      canRetry: false,
      canReveal: false,
      correctCategory: { slug: "adverse-drug-reaction" },
    })
    expect(res.body.revealedAt).toBeTruthy()

    const replay = await as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID })
    expect(replay.body.error.code).toBe("SOLUTION_REVEALED")
  })

  it("refuses to reveal from an older attempt", async () => {
    const first = await start(ALICE)
    await submit(ALICE, first.id, "infection", "unsure")
    const second = await start(ALICE)
    await submit(ALICE, second.id, "infection", "unsure")

    const res = await as(ALICE).post(`/sessions/${first.id}/reveal`)
    expect([res.status, res.body.error.code]).toEqual([
      409,
      "NOT_LATEST_ATTEMPT",
    ])
  })

  it("rejects an unknown answer category", async () => {
    const session = await start(ALICE)
    const res = await as(ALICE).post(`/sessions/${session.id}/submission`, {
      hypothesisCategoryId: "aaaaaaaa-aaaa-4aaa-8aaa-0000000000cc",
      confidence: "unsure",
    })
    expect([res.status, res.body.error.code]).toEqual([400, "INVALID_INPUT"])
  })
})

// --- Concurrency: the row lock is what keeps these honest ---

describe("simultaneous requests", () => {
  it("never spends more moves than the attempt has", async () => {
    const session = await start(ALICE)
    // 10 moves buy five 2-move questions; eight arrive at once
    const replies = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        as(ALICE).post(`/sessions/${session.id}/questions`, {
          body: `Question ${i}`,
        }),
      ),
    )
    const statuses = replies.map((res) => res.status).sort()
    expect(statuses).toEqual([201, 201, 201, 201, 201, 409, 409, 409])

    const view = (await as(ALICE).get(`/sessions/${session.id}`)).body
    expect(view).toMatchObject({ movesRemaining: 0, pointsRemaining: 250 })
    expect(view.questions).toHaveLength(5)
  })

  it("accepts exactly one of several simultaneous submissions", async () => {
    const session = await start(ALICE)
    const replies = await Promise.all([
      submit(ALICE, session.id, "adverse-drug-reaction", "certain"),
      submit(ALICE, session.id, "adverse-drug-reaction", "unsure"),
      submit(ALICE, session.id, "infection", "certain"),
    ])
    const statuses = replies.map((res) => res.status).sort()
    expect(statuses).toEqual([201, 409, 409])
  })

  it("opens exactly one attempt when starts race", async () => {
    const replies = await Promise.all(
      Array.from({ length: 5 }, () =>
        as(ALICE).post("/sessions", { caseId: PUBLIC_CASE_ID }),
      ),
    )
    expect(replies.filter((res) => res.status === 201)).toHaveLength(1)
    expect(new Set(replies.map((res) => res.body.id)).size).toBe(1)
  })
})

// --- A real Supabase token, checked against the live key set (S2) ---

// Public anon key of the local stack (needed to call Supabase Auth)
function localAnonKey() {
  if (process.env.SUPABASE_ANON_KEY) return process.env.SUPABASE_ANON_KEY
  const env = execSync("npx supabase status -o env", { encoding: "utf8" })
  return /^ANON_KEY="?([^"\n]+)"?$/m.exec(env)[1]
}

describe("Supabase-issued tokens", () => {
  it("accepts a real login token via the published keys", async () => {
    const login = await fetch(
      `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: {
          apikey: localAnonKey(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "player@example.com",
          password: "diagnosis-local", // gitleaks:allow
        }),
      },
    )
    const { access_token: token } = await login.json()

    const { auth } = loadConfig({
      SUPABASE_URL,
      DATABASE_URL: API_URL,
    })
    const live = createApp({
      pool,
      verifyToken: createTokenVerifier(auth),
      log: () => {},
    })
    const me = await request(live)
      .get("/me")
      .set("Authorization", `Bearer ${token}`)
    expect(me.status).toBe(200)
    expect(me.body).toMatchObject({ id: SEED_PLAYER_ID, role: "player" })

    // One flipped character in the signature and it is refused
    const tampered = token.slice(0, -2) + (token.at(-2) === "A" ? "B" : "A")
    const bad = await request(live)
      .get("/me")
      .set("Authorization", `Bearer ${tampered}`)
    expect(bad.status).toBe(401)
  }, 30_000)
})
