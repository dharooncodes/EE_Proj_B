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

Twenty-two tables and one view, in three groups.

### Organisations & people

| Table | Holds |
|---|---|
| `organizations` | Us (`internal`) and each `university`. A university has an 8-character `join_code` players use to join it; it can be rotated |
| `users` | One row per Supabase Auth account (same `id` as `auth.users`): role, organisation, when they accepted the terms, a copy of their `email`, an optional `display_name`, and `last_active_at` / `retention_warned_at` for the inactivity rule |
| `terms_acceptances` | Append-only history of every time a user accepted the terms: version, minimum age confirmed, when (L1). Written only by a trigger on `users`; deleted with the account |
| `role_changes` | Append-only audit of every role or organisation change (join, leave, promote, demote, remove, assign) and who made it (S4) |

Roles: `player`, `author`, `org_admin` (reviews and publishes their own
university's cases, manages its members), `admin`. Everyone except a
player must belong to an organisation.

`users.email` is a copy taken from the verified login token, so member
lists can show it without the API reading `auth.users`. It isn't
unique: Supabase Auth owns uniqueness, and the copy can lag behind an
email change until the user's next request.

### Case content (written by authors)

| Table | Holds |
|---|---|
| `disciplines` | The fixed list of specialties (Internal Medicine, Cardiology…) with a `slug` for URLs and a display `position`. Read-only to the API |
| `cases` | Title, summary, discipline, patient details, difficulty, status, visibility, starting moves, hint limit, the hidden correct answer, and a `version` bumped on every save |
| `patient_history` | Sections shown from the start (presenting complaint, medical history…) |
| `vital_signs` | HR, BP, temperature, SpO₂… shown from the start |
| `timeline_events` | The Patient Story feed, in story time (`story_day` 1 = admission) |
| `investigation_actions` | What a move buys. `investigation` costs 1–2 moves; `consult` (a senior doctor's hint) costs 0 but is limited by `cases.hint_limit`. The `result_*` columns are hidden until the move is spent |
| `symptoms` | Known from the start (`revealed_by_action_id` null) or unlocked by one action |
| `hypothesis_categories` | Shared answer options, e.g. "Adverse Drug Reaction" |
| `case_status_changes` | Append-only audit of every `draft` → `in_review` → `published` change, who made it, and the reviewer's `note` when a case is sent back (S12) |

Deleting a case cascades to its history, vitals, timeline, actions and
symptoms. It's refused while any player has an attempt at it.

**Edit conflicts.** Every save sends the `version` it started from. A
save naming an older version is refused, so two authors editing the
same case never silently overwrite each other.

### Player progress (written by the game)

| Table | Holds |
|---|---|
| `player_sessions` | One **attempt** at a case: attempt number (1–3), status, moves left, points pool, when it ended, whether the answer was revealed |
| `session_actions` | Append-only log of every action taken; it doubles as the audit trail |
| `session_questions` | Append-only log of questions asked to ARIA. The API endpoint is a stub and the game has no ARIA screen yet |
| `session_notes` | The player's own notes; editable (`updated_at` set on edit) and deletable |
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
| Only universities have join codes | `join_code_only_universities` |
| A role change actually changes something | `check` on `role_changes` |
| Logs can't be edited or deleted | `app_api` only has `select, insert` on `session_actions`, `session_questions`, `submissions`, `case_status_changes`, `role_changes` |
| Attempts, reports and answer options can't be rewritten | `app_api` can't delete attempts and may only update their progress columns; may only update a report's resolution columns; only reads `hypothesis_categories` |
| A case's owner, author and dates can't be rewritten, and a new case starts as a draft | Column-level `grant insert` and `grant update` on `cases` for `app_api` |
| A university's case can't go public without its org admin's approval, whether by publishing it or by switching a published case to public | `cases_public_consent` trigger on updates (H4) |
| The API can't touch `id` or the terms and age columns, and never deletes users or organisations; accepting again goes through `app_private.accept_terms`, which a trigger copies to `terms_acceptances` (L1) | Column-level `grant update` on `users`; no `delete` grant on either table; select only on `terms_acceptances` |

---

## Access & security

| Role | Can do |
|---|---|
| `anon`, `authenticated` (browser) | Nothing: no grants on our tables, views or functions, and RLS with no policies for them. New tables start locked down too, because Supabase's default grants are revoked |
| `app_api` (group, `nologin`) | Only the privileges granted in the migrations, starting with [`…_security.sql`](migrations/20261018120200_security.sql) and trimmed by [`…_reaudit_grants.sql`](migrations/20261205120000_reaudit_grants.sql) and [`…_case_grants.sql`](migrations/20261225130000_case_grants.sql). No access to the `auth` schema, where password hashes live |
| `api_server` (login, member of `app_api`) | What the API connects as, via `DATABASE_URL` in `server/.env` |
| `retention_job` (group, `nologin`) | The daily retention job. Reads a few `users` columns and calls its own `app_private` functions; warnings are recorded only through `app_private.mark_warned`. **Not** a member of `app_api` (S21) |
| `retention` (login, member of `retention_job`) | What the retention job connects as |

**Locally**, `seed.sql` creates `api_server` (password `api-local-dev`)
and `retention` (password `job-local-dev`). **In production**, someone
creates both once by hand with real passwords. No production
credential ever goes in git (S17).

`player_stats` is `security_invoker`, so it runs with the caller's
privileges and RLS rather than its owner's.

### Deleting accounts (`app_private`)

Anything that deletes an account lives in the `app_private` schema.
Supabase's REST API never exposes that schema, and execute rights on its
functions are granted one by one (PUBLIC's default is revoked). Each
function is `security definer` with an empty `search_path`, so it can
reach `auth.users` without either role being able to read it.

| Function | Called by | Does |
|---|---|---|
| `delete_account` | API (`DELETE /me`) | Deletes the caller's own account; refuses the last internal admin |
| `account_exists` | API | Tells "no profile yet" apart from "account deleted" without reading `auth` |
| `lock_admins` | API (role and member changes) | Serialises anything that could remove the last internal admin |
| `is_last_admin`, `remove_account` | Only the functions above | Internal helpers; no role can call them directly |
| `delete_inactive_account` | Retention job | Deletes an account only if it's still inactive after its idle period and the warning notice has run out. The periods are read inside the function, so the job can't widen them |
| `purge_orphan_auth_users` | Retention job | Removes old sign-ups that never created a profile (at most 500 per run) |
| `trim_auth_audit` | Retention job | Deletes old Supabase Auth audit rows (emails, IPs) |
| `idle_days`, `warn_days` | API and retention job | The idle period for an organisation (its own, else the default) and the warning notice |
| `mark_warned` | Retention job | Records a sent warning, waiting for any change to the university's period so no warning is saved with an out-of-date date |
| `reset_mfa` | API (`POST /admin/users/{id}/mfa-reset`) | Removes another user's authenticators, ends their sessions and audits it; internal admins only. On a hosted project, check the function owner can delete from `auth.mfa_factors` and `auth.sessions` |
| `set_org_retention` | API (`PUT /admin/orgs/{id}/retention`) | Sets or clears a university's idle period, cancels its pending warnings and audits the change; internal admins only |

One more definer function there deletes nothing:
`mfa_enrolled` lets the API ask whether an account has a verified
authenticator (two-step sign-in) without reading `auth.mfa_factors`.
Only the API role can call it.

`keep_admin_factor` is a trigger on `auth.mfa_factors`: Supabase Auth
can't remove the last authenticator of an internal admin or a
university admin. The admin reset and account deletion still can.
Removing the factor from the dashboard or admin API, or soft-deleting
that admin, is refused too: use the in-app reset. **On a hosted project,
check the migration was allowed to create it.**

`before_user_created` is the sign-up hook (H10). It reads no tables, so
it is not `security definer`. Only Supabase Auth can run it. It
refuses an account unless the sign-up declares the terms and the
minimum age. `config.toml` enables it for the local stack only: **on a
hosted project, enable it under Authentication → Hooks** (Before User
Created, Postgres function `app_private.before_user_created`). Dashboard
or admin API invites are refused too, as they carry no consent;
"Create new user" skips the hook.

`config.toml` also makes a password change ask for the current one and
limits sessions to 24 hours, or 8 without a refresh. **On a hosted
project, set all three in the Auth settings**; the session limits need
the Pro plan.

All periods live in the one-row `retention_policy` table, which no app
role can read or change; only a migration does. One that changes the
idle or notice days must also clear `users.retention_warned_at` for
the accounts affected. A university's own
idle period (365 to 2190 days) is
`organizations.retention_idle_days`. Defaults: 730 days idle, 30 days'
notice, 30 days for sign-ups with no profile, 90 days for auth audit
rows, 365 days for `audit_events` and resolved case reports.

The rules behind the job (when to warn, when to delete) are in
[`server/app/domain/retention.py`](../server/app/domain/retention.py).

---

## Local data

[`seed.sql`](seed.sql) runs after the migrations on every
`npx supabase db reset` and is **local development data only**. It
creates the `api_server` and `retention` logins, three organisations
(us and two universities, so "org A can't see org B" can be tested),
the six test accounts listed in the
[root README](../README.md#database), and two sample cases. The seeded
answers still need clinical sign-off before they're used anywhere real
(marked `TODO` in the file).

The disciplines list and the diagnosis categories are not seed data:
the [`…_disciplines.sql`](migrations/20261030120000_disciplines.sql)
and [`…_reaudit_grants.sql`](migrations/20261205120000_reaudit_grants.sql)
migrations insert them, so every database has them.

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
