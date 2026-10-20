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

// Start an in-progress session on the public case; returns its id
async function startSession(client, moves = 10) {
  const { rows } = await client.query(
    `insert into player_sessions (user_id, case_id, moves_remaining)
     values ($1, $2, $3) returning id`,
    [PLAYER_ID, PUBLIC_CASE_ID, moves],
  )
  return rows[0].id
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
      errorCode(
        api,
        `insert into player_sessions (user_id, case_id, moves_remaining)
         values ($1, $2, -1)`,
        [PLAYER_ID, PUBLIC_CASE_ID],
      ),
    )

    expect(code).toBe(CHECK_VIOLATION)
  })

  it("allows only one in-progress attempt per player per case", async () => {
    const code = await rolledBack(api, async () => {
      await startSession(api)
      return errorCode(
        api,
        `insert into player_sessions (user_id, case_id, moves_remaining)
         values ($1, $2, 10)`,
        [PLAYER_ID, PUBLIC_CASE_ID],
      )
    })

    expect(code).toBe(UNIQUE_VIOLATION)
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
  it("sums score, counts completions and the current streak", async () => {
    const stats = await rolledBack(api, async () => {
      const answer = await categoryId(api, "adverse-drug-reaction")
      // Oldest first: correct, wrong, correct, correct → streak of 2
      const results = [
        [true, 3, "2026-01-01"],
        [false, -4, "2026-01-02"],
        [true, 2, "2026-01-03"],
        [true, 1, "2026-01-04"],
      ]
      for (const [isCorrect, delta, day] of results) {
        const { rows } = await api.query(
          `insert into player_sessions (user_id, case_id,
             moves_remaining, status, completed_at)
           values ($1, $2, 5, 'submitted', $3) returning id`,
          [PLAYER_ID, PUBLIC_CASE_ID, day],
        )
        await api.query(
          `insert into submissions (session_id, hypothesis_category_id,
             confidence_level, is_correct, score_delta, submitted_at)
           values ($1, $2, 'unsure', $3, $4, $5)`,
          [rows[0].id, answer, isCorrect, delta, day],
        )
      }
      const { rows } = await api.query(
        `select total_score, current_streak, cases_completed
         from player_stats where user_id = $1`,
        [PLAYER_ID],
      )
      return rows[0]
    })

    expect(stats).toEqual({
      total_score: 2,
      current_streak: 2,
      cases_completed: 4,
    })
  })
})
