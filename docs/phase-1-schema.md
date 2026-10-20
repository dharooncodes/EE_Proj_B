# Phase 1 — Schema & Seed Data: What Was Done

**Branch:** `feat/phase-1-schema` · **PR:** #4 · **Date:** 2026-10-18
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §5, §7, §8 Phase 1

This note explains the database Phase 1 created, the rules it enforces,
how it's locked down, and how to work with it. There's still no game
UI or API endpoint using it — that's Phases 2–4.

---

## TL;DR

- The whole database is defined in **three SQL files** in
  `supabase/migrations/` and rebuilt from scratch with **one command**:
  `npx supabase db reset`.
- Many game rules are enforced by the **database itself**, so even a
  bug in our API can't break them (no negative moves, no double
  submission, etc.).
- The public Supabase key can't read **anything** — every table has
  Row-Level Security and the browser-facing roles have no access.
- The API gets its own **limited database role** that can't touch
  password data or edit the move log.
- **15 automated database tests** prove all of the above, locally and
  in CI on every PR.

---

## 1. Trying it

With Docker Desktop running:

```bash
npx supabase start          # if not already running
npx supabase db reset       # rebuild schema + sample data
npm run test:db -w server   # the 15 database tests
```

Browse the data in Supabase Studio at http://127.0.0.1:54323.

**Local test accounts** — password `diagnosis-local` (local only):

| Email | Role | Organisation | Sees |
|---|---|---|---|
| admin@example.com | admin | Diagnosis Unknown | everything |
| author@example.com | author | Northfield University | its own org's cases |
| player@example.com | player | none | the public library only |
| student@example.com | player | Northfield University | public library + Northfield's case |

---

## 2. Decisions settled

| Decision (BUILD_PLAN §9) | Outcome |
|---|---|
| Database access layer | **`pg` + plain SQL.** Migrations are `.sql` files run by the Supabase CLI we already had — no extra migration tool. The API will use the `pg` driver with parameterised queries (S14). |
| Default moves per case | **10**, stored per case so authors can tune difficulty. |

---

## 3. The schema

Thirteen tables and one view. Full definitions are in
`supabase/migrations/20261018120000_core_schema.sql`.

**Organisations & people**

| Table | Holds |
|---|---|
| `organizations` | Us (`internal`) and each `university` |
| `users` | Role and organisation for each Supabase Auth account, plus when they accepted the terms |

**Case content** — what an author writes

| Table | Holds |
|---|---|
| `cases` | Title, summary, patient details, difficulty, status, visibility, starting moves, the correct answer |
| `patient_history` | History sections shown from the start (presenting complaint, medical history…) |
| `vital_signs` | HR, BP, temperature, SpO₂ |
| `timeline_events` | The Patient Story feed — source (patient/nurse/doctor), story day and time |
| `investigation_actions` | What a move buys: label, cost, and the result that stays hidden until spent. Includes consultant hints (`kind = consult`) |
| `symptoms` | Key symptoms; some known from the start, some unlocked by a specific action |
| `hypothesis_categories` | The shared answer options (Adverse Drug Reaction, Infection, …) |

**Player progress** — what a player does

| Table | Holds |
|---|---|
| `player_sessions` | One attempt at a case: moves remaining, in progress or submitted |
| `session_actions` | Every move spent — append-only, so it doubles as an audit trail |
| `session_notes` | The player's own notes |
| `submissions` | The final answer, confidence, whether it was right, and the score |
| `player_stats` (view) | Total score, current streak, cases completed — calculated from `submissions`, never stored, so it can't drift |

### Changes from the plan's first draft of §5

The plan's table list was a sketch; building it surfaced a few gaps.
BUILD_PLAN §5 has been updated to match.

- **`patient_history` and `vital_signs`** were added — the game screen
  shows these from the start (FR-08), and they didn't fit anywhere.
- **Timeline uses story time** (`story_day`, `story_time`) instead of
  a real date, because cases are fictional and replayed forever.
- **Investigation results** are split into a title, body and optional
  "medical detail" to match the prototype's evidence cards.
- **`submissions.is_correct`** was added; the streak needs it.
- **New cases default to `org` visibility** — an author has to choose
  to make a case public, rather than it leaking out by default.

---

## 4. Rules the database enforces

These hold even if the API has a bug, because the database refuses
the data outright.

| Rule | How | Plan item |
|---|---|---|
| Moves can't go below zero | `check (moves_remaining >= 0)` | S10 |
| One attempt in progress per player per case | Partial unique index | — |
| One submission per attempt | `session_id` is the primary key | S11 |
| An action can only be taken once per attempt | Primary key on (session, action) | S10 |
| A move can only be spent on its own case's actions | Composite foreign keys | S10 |
| Admins and authors must belong to an organisation | Check constraint | S5 |
| A published case must have a correct answer | Check constraint | S12 |
| Moves and submissions can't be edited or deleted | API role has no `UPDATE`/`DELETE` on them | S10, S11 |

---

## 5. Security (S9, S18)

**Locked out: the public key (S9).** The browser holds Supabase's
public key, which maps to the database roles `anon` and
`authenticated`. Those roles have **no privileges** on any of our
tables, and RLS is enabled everywhere with no policies for them — two
independent locks. Tested for real: logging in as a player and
querying the database directly returns `permission denied` on every
table, including the hidden investigation results.

**Limited: the API (S18).** The Express server will connect as
`api_server`, a member of the `app_api` role, which:

- can read and write the game tables it needs, and nothing else;
- **can't read Supabase's `auth` schema**, where password hashes live —
  so even a SQL-injection bug couldn't dump them;
- can only **insert** into `session_actions` and `submissions`, never
  change or delete them.

Locally, `api_server` and its password come from `seed.sql`. In
production it must be created once by hand in the database with a
real password — **no production credential is ever in git**.

**Not done yet, by design:** per-player row rules ("a player sees only
their own sessions") are enforced in the API (S5–S8, Phase 3), because
the API connects as one database role. The database-level locks above
stop anyone going around the API.

---

## 6. Seed data

`supabase/seed.sql` is **local development data only** — it never runs
in production.

- **Case 1 — "The Man Who Couldn't Stop Coughing"** (public): built
  from the `homepage.html` prototype — patient, vitals, history, five
  investigations and Dr. Nadia Chen's hint. Answer seeded as
  **Adverse Drug Reaction** (ramipril cough, bisoprolol bradycardia,
  raised potassium).
- **Case 2 — "The Quiet Afternoon"** (Northfield only): an elderly
  patient with acute confusion from a urinary infection. Answer:
  **Infection**.

> ⚠️ **Clinical sign-off needed.** The prototype never recorded a
> correct answer, and Case 2 is new. Both answers and their medical
> details need checking by someone clinical before these cases are
> used beyond local development (S12). They're marked `TODO` in the
> seed file.

---

## 7. Tests and CI

`server/test-db/schema.test.js` — 15 tests, each run inside a
transaction that's rolled back, so they never leave data behind:

| Area | Tests |
|---|---|
| Seed data | Organisations, accounts and cases match the plan |
| S9 | `anon` and `authenticated` can't read any table or view |
| S18 | API can read cases; can't read `auth.users`; can't edit/delete moves or submissions |
| Integrity | Each rule in §4 above |
| `player_stats` | Score, completions and streak are calculated correctly |

CI has a new **`database`** job: it starts a fresh Supabase in Docker
(applying every migration and the seed) and runs these tests on every
PR. Unit tests stay separate (`npm test`) and need no database.

---

## 8. Working with the schema

- **Never edit a migration that's already on `main`** — create a new
  one: `npx supabase migration new <name>`. Other people's databases
  have already run the old version.
- Every new table needs: RLS enabled, privileges granted to `app_api`
  (only what it needs), and an `app_api` policy. Supabase's default
  grants to `anon`/`authenticated` are switched off, so new tables
  start locked down.
- After pulling someone else's migration: `npx supabase db reset`.

---

## 9. Next

**Phase 2 — game logic** (pure functions, no database): spending moves,
scoring a submission, and case status transitions. **Needed from the
team first:** the scoring values (confidence × correctness), still
open in BUILD_PLAN §9.
