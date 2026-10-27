# Database

How the Diagnosis Unknown database is meant to work: what it stores,
which rules it enforces itself, who may connect to it, and how to change
it safely.

The source of truth is [`migrations/`](migrations/), plain SQL applied
in filename order. This file explains the design; if the two disagree,
the migrations win and this file needs fixing.

---

## The big picture

```
Browser ──(Supabase public key)──> Supabase Auth      (login only)
   │
   └──(access token)──> FastAPI server ──(api_server role)──> Postgres
```

- **The browser never queries the database.** It only uses Supabase
  for login. The public key maps to the `anon` and `authenticated`
  roles, which have no privileges on any of our tables (S9).
- **Only the API server talks to Postgres**, as `api_server`, a login
  user in the limited `app_api` role (S18). See
  [`server/app/db/`](../server/app/db/), the only code with SQL.
- **Per-player rules live in the API** ("you only see your own
  attempts", "you only see your org's cases"), because every request
  arrives as the same database role. The database adds a second lock
  behind it: constraints the API can't break even if it has a bug, and
  RLS that keeps every other role out.

---

## Tables

Fifteen tables and one view, in three groups.

### Organisations & people

| Table | Holds |
|---|---|
| `organizations` | Us (`internal`) and each `university` |
| `users` | One row per Supabase Auth account (same `id` as `auth.users`): role, organisation, when they accepted the terms |

Roles: `player`, `author`, `org_admin` (reviews and publishes their own
university's cases), `admin`. Everyone except a player must belong to
an organisation.

### Case content (written by authors)

| Table | Holds |
|---|---|
| `cases` | Title, summary, patient details, difficulty, status, visibility, starting moves, hint limit, and the hidden correct answer |
| `patient_history` | Sections shown from the start (presenting complaint, medical history…) |
| `vital_signs` | HR, BP, temperature, SpO₂… shown from the start |
| `timeline_events` | The Patient Story feed, in story time (`story_day` 1 = admission) |
| `investigation_actions` | What a move buys. `investigation` costs 1–2 moves; `consult` (a senior doctor's hint) costs 0 but is limited by `cases.hint_limit`. The `result_*` columns are hidden until the move is spent |
| `symptoms` | Known from the start (`revealed_by_action_id` null) or unlocked by one action |
| `hypothesis_categories` | Shared answer options, e.g. "Adverse Drug Reaction" |
| `case_status_changes` | Append-only audit of every `draft` → `in_review` → `published` change and who made it (S12) |

Deleting a case cascades to its history, vitals, timeline, actions and
symptoms. It's refused while any player has an attempt at it.

### Player progress (written by the game)

| Table | Holds |
|---|---|
| `player_sessions` | One **attempt** at a case: attempt number (1–3), status, moves left, points pool, when it ended, whether the answer was revealed |
| `session_actions` | Append-only log of every action taken; it doubles as the audit trail |
| `session_questions` | Append-only log of questions asked to ARIA |
| `session_notes` | The player's own notes; editable and deletable |
| `submissions` | The final answer: chosen category, confidence, whether it was right, score |
| `player_stats` (view) | Total score, current streak, cases completed per player |

`player_stats` is **calculated on every read** from `player_sessions`
and `submissions` and never stored, so it can't drift. A failed attempt
has no submission but still breaks the streak; a case counts as
completed once it's solved or its answer is revealed.

---

## How a game moves through the tables

1. **Browse.** A player sees a case only if it's `published` and either
   `public` or owned by their organisation (`VISIBLE_CASE` in
   [`server/app/db/cases.py`](../server/app/db/cases.py)).
2. **Start.** The API inserts a `player_sessions` row with
   `status = 'in_progress'`. The **server** calculates `attempt`,
   `moves_remaining` and the points pool (`starting_points`,
   `points_remaining`) from the case's difficulty and the player's
   earlier attempts. There are deliberately no column defaults for
   these (S10).
3. **Play.** Each action inserts a `session_actions` row and updates the
   session's moves and points in the same transaction. This reveals the
   action's result and any symptoms it unlocks. ARIA questions go in
   `session_questions` and also cost moves and points.
4. **End.** One of these:
   - **Submit:** insert one `submissions` row, set the session to
     `submitted` and fill `completed_at`.
   - **Fail:** the points pool hits 0, so the session becomes `failed`
     and gets a `completed_at`.
5. **Retry or reveal.** After a wrong answer or a fail, the player may
   start attempt 2 or 3 (a `certain` wrong answer skips one), with a
   smaller pool. They can instead give up and set `revealed_at` on
   their last attempt, which ends the case for them.

The rules for steps 2–5 (costs, scoring, retries) are pure Python in
[`server/app/domain/`](../server/app/domain/).
[`server/app/services/play.py`](../server/app/services/play.py) runs
each step as **one transaction** that first locks the session row
(`select … for update`), so two simultaneous requests can never spend
the same move twice.

---

## Rules the database enforces itself

The database refuses bad data even if the API has a bug.

| Rule | How |
|---|---|
| Moves never go below 0; points stay within the pool | `check` constraints on `player_sessions` |
| One attempt in progress per player per case | Partial unique index `player_sessions_one_active_idx` |
| Attempt numbers are 1–3 and never repeat | `check` + `unique (user_id, case_id, attempt)` |
| An ended attempt has `completed_at`, an open one doesn't | `completed_iff_ended` |
| The answer can only be revealed after an attempt ends | `reveal_after_end` |
| An action can only be taken once per attempt | Primary key `(session_id, investigation_action_id)` |
| A move can only use its own case's actions; a symptom can only be unlocked by its own case's action | Composite foreign keys through `(case_id, id)` |
| One submission per attempt | `submissions.session_id` is the primary key (S11) |
| Hints are free, investigations cost 1–2 | `action_cost_by_kind` |
| A published case has a correct answer | `published_has_answer` (S12) |
| Staff belong to an organisation | `staff_have_org` |
| Logs can't be edited or deleted | `app_api` only has `select, insert` on `session_actions`, `session_questions`, `submissions`, `case_status_changes` |

---

## Access & security

| Role | Can do |
|---|---|
| `anon`, `authenticated` (browser) | Nothing: no grants on our tables, views or functions, and RLS with no policies for them. New tables start locked down too, because Supabase's default grants are revoked |
| `app_api` (group, `nologin`) | Only the privileges listed in [`…_security.sql`](migrations/20261018120200_security.sql) and [`…_game_rules.sql`](migrations/20261019120000_game_rules.sql). No access to the `auth` schema, where password hashes live |
| `api_server` (login, member of `app_api`) | What the API connects as, via `DATABASE_URL` in `server/.env` |

**Locally**, `seed.sql` creates `api_server` with the password
`api-local-dev`. **In production**, someone creates it once by hand
with a real password. No production credential ever goes in git (S17).

`player_stats` is `security_invoker`, so it runs with the caller's
privileges and RLS rather than its owner's.

---

## Local data

[`seed.sql`](seed.sql) runs after the migrations on every
`npx supabase db reset` and is **local development data only**. It
creates the `api_server` login, two organisations, the four test
accounts listed in the [root README](../README.md#database), and two
sample cases. The seeded answers still need clinical sign-off before
they're used anywhere real (marked `TODO` in the file).

```bash
npx supabase start       # start Postgres + Auth in Docker
npx supabase db reset    # drop, re-apply every migration, re-seed
npm run test:db          # schema + API tests against it
```

Browse the data in Supabase Studio at http://127.0.0.1:54323.

---

## Changing the schema

- **Never edit a migration that's already on `main`.** Create a new
  one with `npx supabase migration new <name>`, because other people's
  databases have already run the old one.
- Every new table needs all three:
  1. `alter table … enable row level security`
  2. a `grant` to `app_api` of **only** what the API needs (just
     `select, insert` if it's a log)
  3. matching `app_api` policies
- A value added to an enum can't be used in the same migration
  (Postgres limitation). Use it in a later migration.
- Add or extend a test in
  [`server/tests_db/test_schema.py`](../server/tests_db/test_schema.py)
  for any new rule.
- After pulling someone else's migration, run `npx supabase db reset`.
