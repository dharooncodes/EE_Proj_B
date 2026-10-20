// Author:      Wajid Ali Saleem Chaudhry
// Description: Database tests against the local Supabase stack — seed
//              data, RLS lockout (S9), API role limits (S18), integrity.

import pg from "pg"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

// --- Connections ---

// Local-only defaults from `npx supabase start` and supabase/seed.sql
const LOCAL_DB = "127.0.0.1:54322/postgres"
const ADMIN_URL =
  process.env.TEST_ADMIN_DATABASE_URL ??
  `postgresql://postgres:postgres@${LOCAL_DB}` // gitleaks:allow
const API_URL =
  process.env.TEST_API_DATABASE_URL ??
  `postgresql://api_server:api-local-dev@${LOCAL_DB}` // gitleaks:allow

// --- Seed IDs (supabase/seed.sql) ---

const AUTHOR_ID = "11111111-1111-4111-8111-000000000002"
const PLAYER_ID = "11111111-1111-4111-8111-000000000003"
const PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
const ORG_CASE_ID = "22222222-2222-4222-8222-000000000002"
const ECG_ACTION_ID = "33333333-3333-4333-8333-000000000003"
const HINT_ACTION_ID = "33333333-3333-4333-8333-000000000006"
const ORG_CASE_ACTION_ID = "33333333-3333-4333-8333-000000000011"

// Postgres error codes the tests assert on
const PERMISSION_DENIED = "42501"
const UNIQUE_VIOLATION = "23505"
const CHECK_VIOLATION = "23514"
const FOREIGN_KEY_VIOLATION = "23503"

let admin
let api

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL })
  api = new pg.Client({ connectionString: API_URL })
  await Promise.all([admin.connect(), api.connect()])
})

afterAll(async () => {
  await Promise.all([admin?.end(), api?.end()])
})

// --- Helpers ---

// Run fn inside a transaction that is always rolled back
async function rolledBack(client, fn) {
  await client.query("begin")
  try {
    return await fn()
  } finally {
    await client.query("rollback")
  }
}

// Resolve to the Postgres error code a query fails with
async function errorCode(client, sql, params) {
  try {
    await client.query(sql, params)
  } catch (error) {
    return error.code
  }
  throw new Error(`Expected query to fail: ${sql}`)
}

// Insert a session for the seed player; returns its id. Defaults to a
// fresh first attempt on the public (medium, 1000-point) case.
async function insertSession(client, fields = {}) {
  const row = {
    user_id: PLAYER_ID,
    case_id: PUBLIC_CASE_ID,
    moves_remaining: 10,
    starting_points: 1000,
    points_remaining: 1000,
    ...fields,
  }
  const columns = Object.keys(row)
  const values = columns.map((_, i) => `$${i + 1}`)
  const { rows } = await client.query(
    `insert into player_sessions (${columns.join(", ")})
     values (${values.join(", ")}) returning id`,
    Object.values(row),
  )
  return rows[0].id
}

// Resolve to the Postgres error code inserting this session fails with
async function insertSessionError(client, fields) {
  try {
    await insertSession(client, fields)
  } catch (error) {
    return error.code
  }
  throw new Error("Expected the session insert to fail")
}

// Start an in-progress session on the public case; returns its id
async function startSession(client) {
  return insertSession(client)
}

// Insert an ended attempt, plus its submission unless it failed
async function endAttempt(client, answer, { submission, ...fields }) {
  const sessionId = await insertSession(client, {
    status: submission ? "submitted" : "failed",
    ...fields,
  })
  if (submission) {
    const [isCorrect, delta] = submission
    await client.query(
      `insert into submissions (session_id, hypothesis_category_id,
         confidence_level, is_correct, score_delta, submitted_at)
       values ($1, $2, 'unsure', $3, $4, $5)`,
      [sessionId, answer, isCorrect, delta, fields.completed_at],
    )
  }
  return sessionId
}

// Id of a hypothesis category by slug
async function categoryId(client, slug) {
  const { rows } = await client.query(
    "select id from hypothesis_categories where slug = $1",
    [slug],
  )
  return rows[0].id
}

// --- Seed data ---

describe("seed data", () => {
  it("has the organisations, accounts and cases from the plan", async () => {
    const { rows } = await admin.query(`
      select
        (select count(*) from organizations)::int as orgs,
        (select count(*) from users)::int as users,
        (select count(*) from users where role = 'player'
           and organization_id is null)::int as players_without_org,
        (select count(*) from cases where status = 'published'
           and visibility = 'public')::int as public_cases,
        (select count(*) from cases where status = 'published'
           and visibility = 'org')::int as org_cases
    `)

    expect(rows[0]).toEqual({
      orgs: 2,
      users: 4,
      players_without_org: 1,
      public_cases: 1,
      org_cases: 1,
    })
  })
})

// --- S9: public Supabase roles are locked out ---

describe("public roles (S9)", () => {
  it.each(["anon", "authenticated"])(
    "%s cannot read any table or view",
    async (role) => {
      const objects = [
        "cases",
        "investigation_actions",
        "users",
        "submissions",
        "session_questions",
        "case_status_changes",
        "player_stats",
      ]
      for (const object of objects) {
        const code = await rolledBack(admin, async () => {
          await admin.query(`set local role ${role}`)
          return errorCode(admin, `select * from ${object}`)
        })
        expect(code, `${role} reading ${object}`).toBe(PERMISSION_DENIED)
      }
    },
  )
})

// --- S18: the API role has only what it needs ---

describe("API role (S18)", () => {
  it("can read case content", async () => {
    const { rows } = await api.query("select count(*)::int as n from cases")

    expect(rows[0].n).toBe(2)
  })

  it("cannot read Supabase's auth schema (password hashes)", async () => {
    expect(await errorCode(api, "select * from auth.users")).toBe(
      PERMISSION_DENIED,
    )
  })

  it("cannot edit or delete the move log", async () => {
    expect(
      await errorCode(api, "update session_actions set spent_at = now()"),
    ).toBe(PERMISSION_DENIED)
    expect(await errorCode(api, "delete from session_actions")).toBe(
      PERMISSION_DENIED,
    )
  })

  it.each(["session_questions", "case_status_changes"])(
    "cannot edit or delete %s (append-only)",
    async (table) => {
      expect(await errorCode(api, `update ${table} set id = id`)).toBe(
        PERMISSION_DENIED,
      )
      expect(await errorCode(api, `delete from ${table}`)).toBe(
        PERMISSION_DENIED,
      )
    },
  )

  it("cannot edit or delete submissions", async () => {
    expect(
      await errorCode(api, "update submissions set score_delta = 99"),
    ).toBe(PERMISSION_DENIED)
    expect(await errorCode(api, "delete from submissions")).toBe(
      PERMISSION_DENIED,
    )
  })
})

// --- Integrity rules enforced by the database ---

describe("integrity", () => {
  it("rejects negative moves remaining", async () => {
    const code = await rolledBack(api, () =>
      insertSessionError(api, { moves_remaining: -1 }),
    )

    expect(code).toBe(CHECK_VIOLATION)
  })

  it("allows only one in-progress attempt per player per case", async () => {
    const code = await rolledBack(api, async () => {
      await startSession(api)
      // A different attempt number, so only the in-progress rule fires
      return insertSessionError(api, { attempt: 2 })
    })

    expect(code).toBe(UNIQUE_VIOLATION)
  })

  it("allows each attempt number once per player per case", async () => {
    const code = await rolledBack(api, async () => {
      const ended = { status: "failed", completed_at: "2026-01-01" }
      await insertSession(api, ended)
      return insertSessionError(api, ended)
    })

    expect(code).toBe(UNIQUE_VIOLATION)
  })

  it.each([
    ["a fourth attempt", { attempt: 4 }],
    ["more points left than the pool started with", { points_remaining: 1001 }],
    ["a negative points pool", { points_remaining: -1 }],
    ["a failed attempt with no completion time", { status: "failed" }],
    ["revealing the answer mid-attempt", { revealed_at: "2026-01-01" }],
  ])("rejects %s", async (_label, fields) => {
    const code = await rolledBack(api, () => insertSessionError(api, fields))

    expect(code).toBe(CHECK_VIOLATION)
  })

  it("keeps hints free and investigations at 1–2 moves", async () => {
    // Separate transactions: one error aborts the rest of a transaction
    const setCost = (id, cost) =>
      rolledBack(api, () =>
        errorCode(
          api,
          "update investigation_actions set cost = $2 where id = $1",
          [id, cost],
        ),
      )

    expect(await setCost(HINT_ACTION_ID, 1)).toBe(CHECK_VIOLATION)
    expect(await setCost(ECG_ACTION_ID, 3)).toBe(CHECK_VIOLATION)
  })

  it("accepts the university admin role for an org member", async () => {
    const { rows } = await rolledBack(api, () =>
      api.query(
        `update users set role = 'org_admin' where id = $1
         returning role`,
        [AUTHOR_ID],
      ),
    )

    expect(rows[0].role).toBe("org_admin")
  })

  it("blocks a second submission for the same attempt (S11)", async () => {
    const code = await rolledBack(api, async () => {
      const sessionId = await startSession(api)
      const answer = await categoryId(api, "adverse-drug-reaction")
      const insert = `insert into submissions (session_id,
          hypothesis_category_id, confidence_level, is_correct,
          score_delta)
        values ($1, $2, 'certain', true, 3)`
      await api.query(insert, [sessionId, answer])
      return errorCode(api, insert, [sessionId, answer])
    })

    expect(code).toBe(UNIQUE_VIOLATION)
  })

  it("blocks taking the same action twice in one attempt", async () => {
    const code = await rolledBack(api, async () => {
      const sessionId = await startSession(api)
      const insert = `insert into session_actions (session_id, case_id,
          investigation_action_id) values ($1, $2, $3)`
      const params = [sessionId, PUBLIC_CASE_ID, ECG_ACTION_ID]
      await api.query(insert, params)
      return errorCode(api, insert, params)
    })

    expect(code).toBe(UNIQUE_VIOLATION)
  })

  it("blocks spending a move on another case's action", async () => {
    const code = await rolledBack(api, async () => {
      const sessionId = await startSession(api)
      return errorCode(
        api,
        `insert into session_actions (session_id, case_id,
           investigation_action_id) values ($1, $2, $3)`,
        [sessionId, ORG_CASE_ID, ORG_CASE_ACTION_ID],
      )
    })

    expect(code).toBe(FOREIGN_KEY_VIOLATION)
  })

  it("requires authors and admins to belong to an organisation", async () => {
    const code = await rolledBack(api, () =>
      errorCode(api, "update users set organization_id = null where id = $1", [
        AUTHOR_ID,
      ]),
    )

    expect(code).toBe(CHECK_VIOLATION)
  })

  it("refuses a published case with no correct answer (S12)", async () => {
    const code = await rolledBack(api, () =>
      errorCode(
        api,
        "update cases set correct_category_id = null where id = $1",
        [PUBLIC_CASE_ID],
      ),
    )

    expect(code).toBe(CHECK_VIOLATION)
  })
})

// --- player_stats view ---

describe("player_stats", () => {
  // Load the seed player's stats row
  async function statsFor(client) {
    const { rows } = await client.query(
      `select total_score, current_streak, cases_completed
       from player_stats where user_id = $1`,
      [PLAYER_ID],
    )
    return rows[0]
  }

  it("counts a solved retry once and streaks across cases", async () => {
    const stats = await rolledBack(api, async () => {
      const answer = await categoryId(api, "adverse-drug-reaction")
      // Public case: miss, then solved on the retry
      await endAttempt(api, answer, {
        submission: [false, 0],
        completed_at: "2026-01-01",
      })
      await endAttempt(api, answer, {
        submission: [true, 600],
        attempt: 2,
        starting_points: 750,
        points_remaining: 600,
        completed_at: "2026-01-02",
      })
      // Org case: solved first time
      await endAttempt(api, answer, {
        submission: [true, 900],
        case_id: ORG_CASE_ID,
        completed_at: "2026-01-03",
      })
      return statsFor(api)
    })

    expect(stats).toEqual({
      total_score: 1500,
      current_streak: 2,
      cases_completed: 2,
    })
  })

  it("treats a fail as a miss and a reveal as completed", async () => {
    const stats = await rolledBack(api, async () => {
      const answer = await categoryId(api, "adverse-drug-reaction")
      await endAttempt(api, answer, {
        submission: [true, 900],
        completed_at: "2026-01-01",
      })
      // Org case: pool ran out, then the player revealed the answer
      await endAttempt(api, answer, {
        case_id: ORG_CASE_ID,
        points_remaining: 0,
        completed_at: "2026-01-02",
        revealed_at: "2026-01-02",
      })
      return statsFor(api)
    })

    expect(stats).toEqual({
      total_score: 900,
      current_streak: 0,
      cases_completed: 2,
    })
  })

  it("ignores attempts still in progress", async () => {
    const stats = await rolledBack(api, async () => {
      await startSession(api)
      return statsFor(api)
    })

    expect(stats).toBeUndefined()
  })
})
