# Diagnosis Unknown — Build Plan

**Status:** Approved by the team on 2026-10-14 (PR #1)
**Requirements:** see [`FNFR.md`](FNFR.md)
**Visual references:** the static prototypes `index.html`,
`homepage.html`, `dashboard.html` and `about_us.html` were rebuilt as
the React client in Phase 4 and then removed; they remain in git
history (last present in commit `cd220ee`).

This document is the plan for turning the static prototypes into a
working web app. Every piece of work should map to a phase below;
changes to the plan itself go through a PR like any other change.

---

## 1. Goal

A browser game for medical trainees: open a patient case, spend a
limited number of **moves** on investigations, then submit a
**hypothesis category + confidence level** for a risk/reward score.
Our team authors the first cases; university partners author their
own later, behind a review step.

Anyone can sign up and play the **public** case library. Each
university can also keep **org-only** cases that only its own
students see — a partner might contribute some cases to the public
set and keep others for internal teaching.

## 2. Architecture

```
Browser (React SPA)
  three-panel player UI + role-gated authoring screens
  holds a Supabase Auth session (JWT) — nothing else
        │  REST + Authorization: Bearer <jwt>
        ▼
API server (Python + FastAPI)          <- the code we write
  verifies the JWT on every request
  owns move-spending, scoring, case review workflow,
  authoring CRUD, org-scoped authorization
        │  SQL
        ▼
Supabase (managed Postgres + Auth)
  storage and identity only; RLS on as defense-in-depth
```

The frontend never queries the database directly.

## 3. Stack

| Concern | Choice | Notes |
|---|---|---|
| Frontend | React + Vite | Plain JS (JSX) |
| Backend | Python 3.13 + FastAPI | **Decided 2026-10-20** — see §9. uv for packages |
| Database | Postgres via Supabase | Local dev via Supabase CLI (Docker) |
| Auth | Supabase Auth | API verifies JWTs; no custom password handling |
| DB access | psycopg 3 + plain SQL migrations (Supabase CLI) | Decided — see §9 |
| Unit / integration tests | pytest + FastAPI TestClient | |
| E2E | Playwright | One smoke test |
| CI | GitHub Actions | Lint + tests on every PR |

## 4. Repository layout

```
EE_Proj_B/
├── client/                 React app (Vite)
│   └── src/
│       ├── auth/           Supabase Auth session, sign-in modal, guard
│       ├── components/     shared UI: modal, tabs, chips, CAPTCHA
│       ├── content/        disclaimer text, team list
│       ├── layout/         page frame (header, footer)
│       ├── lib/            api() fetch wrapper, queries, auth client
│       ├── pages/          one component per route
│       ├── play/           the three play panels and their API hooks
│       ├── theme/          light/dark theme
│       └── test/           test setup, fakes and fixtures
├── server/                 Python (uv project: pyproject.toml, uv.lock)
│   ├── app/
│   │   ├── domain/         pure logic: scoring, moves, case status
│   │   ├── services/       game flows: one locked transaction each
│   │   ├── api/            FastAPI routers, dependencies, errors
│   │   ├── auth/           Supabase token verification
│   │   ├── db/             pool, queries
│   │   └── main.py         app factory (create_app / build_app)
│   ├── tests/              unit tests (no database)
│   └── tests_db/           schema + API tests (local Supabase)
├── supabase/               migrations, seed.sql, local config
├── e2e/                    Playwright smoke test
├── .github/workflows/      CI
├── FNFR.md
└── BUILD_PLAN.md
```

The root `package.json` is an npm workspace for `client` and also
holds shortcut scripts (`npm run dev`, `npm test`, `npm run lint`)
that call `uv` for the server, so one set of commands covers both.

## 5. Data model

**Content & access**

| Table | Key columns |
|---|---|
| `organizations` | id, name, type (`internal` / `university`), join_code (universities only), join_code_rotated_at |
| `users` | id (= Supabase Auth user id), organization_id (nullable — required for every role except `player`), role (`admin` / `org_admin` / `author` / `player`), email (from the login token), display_name, accepted_terms_at |
| `hypothesis_categories` | id, slug, name (shared lookup) |
| `disciplines` | id, slug, name, position (shared lookup, seeded by its migration; the player's discipline grid) |
| `cases` | id, organization_id (owner), created_by, visibility (`public` / `org`, default `org`), title, summary, discipline_id, status, difficulty, correct_category_id (required once published), starting_moves (default 10), hint_limit (1–2, default 1), patient name/age/sex/occupation, version (bumped by every save) |
| `patient_history` | case_id, section (e.g. Presenting complaint), body, position — visible from the start |
| `vital_signs` | case_id, label, value, unit, position — visible from the start |
| `timeline_events` | case_id, source (patient/nurse/doctor), story_day (1 = admission), story_time, body |
| `investigation_actions` | case_id, kind (`investigation` / `consult`), label, cost (investigation 1–2 moves; consult = free hint, 0), result_title, result_body, result_medical_detail, position |
| `symptoms` | case_id, name, is_key_symptom, revealed_by_action_id (nullable = known from the start) |

**Player progress**

| Table | Key columns |
|---|---|
| `player_sessions` | id, user_id, case_id, attempt (1–3, unique per player + case), status (`in_progress` / `submitted` / `failed`), moves_remaining, starting_points, points_remaining, revealed_at, started_at, completed_at |
| `session_actions` | session_id, case_id, investigation_action_id, spent_at (append-only; one row per action per attempt) |
| `session_questions` | session_id, body, asked_at (ARIA questions; append-only, repeatable) |
| `session_notes` | session_id, body, created_at |
| `submissions` | session_id (**unique**), hypothesis_category_id, confidence_level, is_correct, score_delta, submitted_at (append-only) |
| `player_stats` | **view** over ended attempts: total_score, current_streak (a miss or a failed attempt resets it), cases_completed (solved or revealed) |
| `case_status_changes` | case_id, from_status, to_status, changed_by, changed_at, note (required when sending a case back) (S12 audit; append-only) |
| `role_changes` | user_id, changed_by, from_role, to_role, from_org_id, to_org_id, reason (join / leave / promote / demote / remove / assign), changed_at (S4 audit; append-only) |

Full definitions, constraints and indexes live in
[`supabase/migrations/`](supabase/migrations/).

## 6. Access rules

| Role | Can |
|---|---|
| `admin` | Everything, across all organizations; the only role that can publish to the **public** library |
| `org_admin` | University admin: in **their own org**, submit, reject, approve (`org`-visibility cases only) and unpublish cases; rotate the join code; move members between `player` and `author`, or remove them |
| `author` | Create/edit cases in **their own org** only, while `draft` |
| `player` | Play `published` cases that are `public`, or `org` cases owned by **their own** org; read/write **only their own** sessions, notes, submissions |

Enforced in the API (`middleware/`), backed by RLS policies. Instructor
view is deferred.

**Case visibility:** the owning org always controls its cases.
`public` cases go into the shared library for every player; `org`
cases are visible only to players in the owning org. A player with
no org sees only the public library. An org-only case that a player
isn't allowed to see returns **404, not 403**, so its existence
isn't revealed.

**Case lifecycle:** `draft → in_review → published`. Authors and org
admins submit for review; an org admin can reject (`in_review →
draft`), approve their own org's org-only cases, and unpublish
(`published → draft`, needed before editing). Publishing a `public`
case needs an internal admin. Review can't be skipped, and every
change is logged in `case_status_changes`.

### Accounts & authentication

- **Supabase Auth handles credentials.** Passwords go from the
  browser straight to Supabase and are never seen, stored or logged
  by our API.
- **Open sign-up, players only.** Anyone with any email address can
  register. Email verification and a CAPTCHA are required. A new
  account is always created as `player` with no org — the role is
  set by the API, never taken from the request.
- **Authors and admins are invite-only.** An org admin may make a
  member of their own org an author; only internal admins create org
  admins or admins or move users between orgs. Nobody changes their
  own role, and every change is recorded in `role_changes`.
- **Joining an org** (to see its org-only cases) is a separate step
  from sign-up: the player types the university's join code on their
  profile (see §9).
- **Every API request** carries the Supabase access token; the API
  verifies its signature, expiry, audience and issuer, then loads
  role and org from our `users` table. Roles are **never** read from
  Supabase `user_metadata`, which users can edit themselves.
- **Keys:** only the Supabase URL and anon (publishable) key reach
  the browser. The service-role key is never shipped to the client.
  Secrets live in a git-ignored `.env` locally and in GitHub Actions
  secrets / the host's environment in CI and production.

### Disclaimer

This is an educational simulation, not medical advice. Players must
accept a disclaimer and terms of use at sign-up (stored as
`users.accepted_terms_at`), and the disclaimer is visible from every
case screen.

## 7. Security

Every security measure in the plan is listed here once, in plain
language, with an ID. The phases in §8 refer to these IDs, and
Phase 6 checks that every item is actually in place. If a term is
unfamiliar, see the glossary at the end of this section.

### A. Accounts & login

**S1 · Passwords are handled by Supabase, not us**
- *Risk:* we store or log passwords badly and they leak.
- *We:* passwords go from the browser straight to Supabase, which
  stores only a slow one-way hash (bcrypt). Our code and tables
  never contain a password. Minimum length 8 in Supabase settings.
- *Phase:* 0 (settings), 4 (login pages)

**S2 · Every API request proves who is making it**
- *Risk:* someone calls our API pretending to be another user.
- *We:* every request carries a login token (JWT) from Supabase.
  The API checks it is genuine, not expired and meant for us before
  doing anything; otherwise it answers 401.
- *Phase:* 3

**S3 · Roles come from our database, not from the user**
- *Risk:* a user edits their own profile data to say "admin".
- *We:* role and org are read only from our `users` table. Supabase
  `user_metadata` (which users can edit) is never trusted.
- *Phase:* 3

**S4 · Sign-up can only create players**
- *Risk:* someone signs up and gives themselves author/admin rights,
  or bots mass-create accounts.
- *We:* the API always creates new accounts as `player` with no org,
  ignoring anything else sent. Email verification and CAPTCHA are
  on. Authors/admins are invite-only, and promotions are recorded.
- *Phase:* 3, 4, 5

### B. Who can see what

**S5 · Universities only see their own cases**
- *Risk:* University A reads or edits University B's cases.
- *We:* an author's org is taken from their login, never from the
  request, and every case query is filtered by it.
- *Phase:* 5

**S6 · Players only see their own progress**
- *Risk:* a player reads another player's notes, moves or scores.
- *We:* every session, note and submission query is filtered by the
  logged-in user's ID.
- *Phase:* 3

**S7 · Org-only cases stay hidden from outsiders**
- *Risk:* a player outside the university opens its internal cases,
  or learns they exist.
- *We:* org-only cases are returned only to players in that org;
  anyone else gets 404 ("not found"), as if the case didn't exist.
- *Phase:* 3

**S8 · Players can't see the answer early**
- *Risk:* a player opens the browser's network tab and reads the
  correct diagnosis, or results they haven't paid moves for.
- *We:* the API never sends `correct_category_id`, and only sends
  results/symptoms the player has unlocked.
- *Phase:* 3

**S9 · The database has its own lock (RLS) as a backup**
- *Risk:* a bug in our API, or someone using the public Supabase key
  to query the database directly.
- *We:* Row-Level Security is switched on for every table. The roles
  behind the public key (`anon`, `authenticated`) have no grants and
  no policies, so they can't read anything at all; only the API's own
  role has policies. Per-player row rules are enforced in the API
  (S5–S8), since the API connects as one database role.
- *Phase:* 1, checked in 6

### C. Game integrity

**S10 · The server decides moves and score**
- *Risk:* a player edits the request to give themselves more moves
  or a higher score.
- *We:* moves remaining and score are calculated only on the server;
  any count or score sent by the browser is ignored.
- *Phase:* 2, 3

**S11 · One submission per attempt**
- *Risk:* a player submits several diagnoses and keeps the best one.
- *We:* the database allows only one submission per session, and the
  session is locked once submitted.
- *Phase:* 1, 3

**S12 · Cases are reviewed before trainees see them**
- *Risk:* a case goes live with a wrong "correct" diagnosis.
- *We:* draft → in review → published; only an admin (or, for its
  own org-only cases, a university's org admin) can publish, and
  every status change records who made it and when.
- *Phase:* 2, 5

### D. Input & web security

**S13 · All input is checked**
- *Risk:* malformed or oversized data crashes the API or corrupts
  the database.
- *We:* every request body is validated against a schema; anything
  that doesn't match is rejected with 400. Request size is capped.
- *Phase:* 3, 5

**S14 · No SQL injection**
- *Risk:* text typed into a form is run as a database command.
- *We:* all queries use parameters (`$1`, `$2`) — user text is never
  pasted into SQL strings.
- *Phase:* 3, 5

**S15 · No script injection (XSS)**
- *Risk:* a case or note containing a hidden script runs in other
  players' browsers and steals their login.
- *We:* text is always displayed as plain text (React's default);
  `dangerouslySetInnerHTML` is banned for case and note content.
- *Phase:* 4, 5

**S16 · Web server hardening**
- *Risk:* other websites calling our API, brute-force attempts,
  browser-level attacks.
- *We:* security headers (set by a FastAPI middleware; the
  server moved from Express, so not `helmet`), only our own sites
  allowed to call the API (CORS), and rate limits on our endpoints
  (moves, submissions, join-code guesses). Login and sign-up go to
  Supabase, which applies its own rate limits — we review those
  settings.
- *Phase:* 6

### E. Secrets & dependencies

**S17 · Secrets never go into git**
- *Risk:* a password or key is committed and becomes public.
- *We:* secrets live in a git-ignored `.env` (locally) and in GitHub
  / hosting settings (CI, production). CI scans every commit for
  leaked secrets (gitleaks).
- *Phase:* 0

**S18 · Each part gets only the access it needs**
- *Risk:* a powerful key leaks, or a bug in the API can reach data
  it never needed (e.g. password hashes).
- *We:* the browser only gets the public (anon) key. The admin
  (service-role) key never leaves the server side. The API connects
  to the database with a limited role that can't read the `auth`
  schema.
- *Phase:* 1, 4

**S19 · Third-party packages are kept safe**
- *Risk:* a library we use has a known vulnerability.
- *We:* `npm audit` runs in CI and Dependabot opens update PRs. No
  high/critical findings are allowed to merge.
- *Phase:* 0

### F. Data & privacy

**S20 · Errors and logs don't leak information**
- *Risk:* error messages reveal how the system works, or logs end up
  holding tokens and personal data.
- *We:* the API returns generic error messages (no stack traces);
  tokens, passwords and personal data are never logged.
- *Phase:* 3, checked in 6

**S21 · We keep only the data we need**
- *Risk:* holding more personal data than necessary, for longer than
  necessary.
- *We:* store email, role, org and game progress only. Users can
  delete their account themselves (password re-entered). Accounts
  unused for 2 years are deleted after an email warning 30 days
  before; sign-ups that never made a profile go after 30 days, and
  Supabase's sign-in audit rows after 90 days.
- *Phase:* 6

**S22 · Disclaimer accepted at sign-up**
- *Risk:* the game is mistaken for real medical advice.
- *We:* players accept the disclaimer and terms at sign-up (stored
  with a timestamp); it stays visible from every case screen.
- *Phase:* 4

### How this is verified

- **Unit and integration tests** for S5–S8, S10, S11 and S12 run in
  CI on every PR.
- **Phase 6** adds a written threat model and an **authorization
  matrix test**: every endpoint is tried as every role, against own
  data, another user's data, another org's data, and public vs
  org-only cases, and each must be allowed or denied as expected.
- **Second reviewer:** a team member other than the author ticks off
  S1–S22 before external launch.

### Glossary

| Term | Meaning |
|---|---|
| JWT / access token | A signed "ID card" Supabase gives a user at login; sent with every API request. Expires after about an hour |
| 401 / 403 / 404 | "Not logged in" / "Logged in but not allowed" / "Not found" |
| RLS (Row-Level Security) | Postgres rules that decide, row by row, what each user may read or write — a second lock behind the API |
| Anon key vs service-role key | The anon key is public and limited by RLS. The service-role key bypasses all security and must stay secret |
| Least privilege | Give each part of the system only the access it needs, so a leak or bug does limited damage |
| Hash (bcrypt) | A one-way scramble of a password; it can be checked but not reversed |
| SQL injection | Tricking a database into running typed text as a command |
| XSS (cross-site scripting) | Getting a malicious script to run in someone else's browser |
| CORS | Browser rule controlling which websites may call our API |
| Rate limit | A cap on how many requests one user/IP can make in a time window |
| CAPTCHA | A check that a human, not a bot, is signing up |
| Secret scanning | An automatic check that no keys or passwords were committed |
| Threat model | A short written list of "what could go wrong, and what stops it" |

## 8. Phases

Each phase ends with its tests passing and a short demo in the PR.
Each phase lists the security items (§7) it delivers, so they're
done when they're cheapest. Phase 6 then checks all of them
together.

### Phase 0 — Scaffold
- npm workspaces, Vite client, API server with `GET /health`
  (built in Express; rebuilt in Python/FastAPI in Phase 3 — §9)
- ESLint + Prettier, `.gitignore`, `.env.example`
- Supabase CLI local stack; README "Getting Started" rewritten to match
- CI workflow running lint + tests

**Security:** S17 (`.env` git-ignored, secret scanning in CI),
S19 (`npm audit` + Dependabot), S1 (Supabase password settings).

**Done when:** `npm run dev` serves the client and `/health` returns
200; CI is green.

### Phase 1 — Schema & seed data
- Migrations for every table in §5, plus the `player_stats` view
- Constraints: unique `submissions.session_id`, status/role/
  visibility enums, `moves_remaining >= 0`, `organization_id`
  required when role is `admin` or `author`
- Seed: one internal org and one university org; one admin; one
  player with no org and one player in the university org; one
  published public case built from the prototype's content and one
  published org-only case

**Security:** S9 (RLS on every table), S18 (limited database role
for the API), S11 (one submission per session constraint).

**Done when:** a fresh database migrates + seeds from one command.

### Phase 2 — Domain logic (pure functions, no I/O)
- `server/app/domain/rules.py` — every game-balance number (§9)
- `spend_move(session, action, hint_limit=...)` — investigations cost
  moves + 5% of the pool; consults are free hints up to the case's
  limit; rejects if out of moves, already taken, or wrong case; an
  empty pool fails the attempt
- `ask_question(session)` — ARIA: 2 moves + 15% of the pool, repeatable
- `revealed_symptoms(symptoms, taken_action_ids)`
- `starting_points` / `score_submission` — 0 if wrong; otherwise
  remaining pool + 2% of the pool per move left, × confidence
- `next_attempt` / `reveal_solution` — two retries (75%, then 50% of the
  pool, moves reset); a wrong "certain" burns a retry
- `transition_case_status(case, next, actor, now)` — enforces §6 and
  returns the audit row
- Migration `20261019120000_game_rules.sql` for the columns and
  tables these rules need (§5)

**Security:** S10 (server decides moves and score), S12 (only
valid status changes allowed, each one recorded).

**Done when:** unit tests cover every branch (`npm test` enforces
100% branch coverage of `app/domain`).

### Phase 3 — Player API
- JWT-verification middleware; role/org guard helpers
- `POST /me` — creates the caller's `users` row on first login
  (always `player`, records terms acceptance); `GET /me`
- `GET /cases` (published, filtered by visibility), `GET /cases/:id`,
  `GET /hypothesis-categories`
- `POST /sessions` (start, resume or retry), `GET /sessions/:id`
- `POST /sessions/:id/actions` — spends a move, returns the result
- `POST /sessions/:id/questions` — ARIA (stub answer)
- `POST /sessions/:id/notes`
- `POST /sessions/:id/submission` — locks the session, stores score
- `POST /sessions/:id/reveal` — shows the answer, finishes the case
- `GET /me/stats`
- Every move/submission locks the session row (`select … for
  update`); details in [`docs/phase-3-api.md`](docs/phase-3-api.md)

**Security:** S2 (token checked on every request), S3 (roles from
our table), S4 (sign-up creates players only), S6 (own progress
only), S7 (org-only cases hidden), S8 (no answer leakage), S10,
S11, S13 (input validation), S14 (no SQL injection), S20 (safe
errors and logs).

**Done when:** integration tests against local Postgres prove a
player cannot read or write another player's session, and cannot
see another org's org-only cases.

### Phase 4 — Player UI

**Status:** done 2026-10-30 — see
[`docs/phase-4-ui.md`](docs/phase-4-ui.md).

- Landing page rebuilt from `index.html`, including the light/dark
  theme toggle; its login/register modal wired to Supabase Auth
- Sign-up (with CAPTCHA + disclaimer/terms acceptance), login,
  email verification and password reset (Supabase Auth)
- Disclaimer visible from every case screen
- Discipline grid (`GET /disciplines`, visible case counts), then
  the case list (public library, plus own org's cases when
  applicable), then the three-panel play view rebuilt as components
  from `homepage.html`: Patient Story, Case Workspace (Clues / Data /
  Hypothesis tabs), Decision Panel
- Save & Exit resumes the same session

**Security:** S1 (login via Supabase), S4 (CAPTCHA + email
verification), S15 (no script injection), S18 (only the anon key in
the browser), S22 (disclaimer).

**Done when:** a player can finish the seeded case in the browser.

### Phase 5 — Authoring & review

**Status:** done 2026-11-02 — see
[`docs/phase-5-authoring.md`](docs/phase-5-authoring.md).

- API: case CRUD for authors (own org, drafts only, choose
  `public` or `org` visibility), submit for review, admin
  approve/reject/unpublish
- Org membership: let players join an org (method per §9);
  admin-only promotion of a user to `author`
- UI: case editor (timeline, symptoms, actions, correct category),
  admin review queue

**Security:** S4 (invite-only authors, recorded promotions), S5
(universities see only their own cases), S12 (review before
publish, status changes recorded), S13, S14, S15.

**Done when:** an author in org A cannot see or edit org B's cases
(integration test), and a new case can go draft → published.

### Phase 6 — Security review

**Status:** built 2026-11-04, awaiting the second reviewer (Daniyaal)
— see [`docs/phase-6-security.md`](docs/phase-6-security.md),
[`docs/threat-model.md`](docs/threat-model.md) and
[`docs/security-checklist.md`](docs/security-checklist.md).

A dedicated pass once every endpoint exists, before the app is
shown to anyone outside the team. Builds what's left and checks
everything in §7.

- **Threat model** — write the short "what could go wrong, and what
  stops it" document, using §7 as the starting list
- **Authorization matrix test** — as described in §7 "How this is
  verified", run in CI
- **Build the remaining items** — S16 (headers, CORS, rate limits),
  S21 (retention period and account deletion)
- **Check the rest** — S9 (try reading the database directly with a
  player's token; must be denied), S17 (secret scan across the full
  git history), S19 (no high/critical audit findings), S20 (no stack
  traces or tokens in responses or logs)

**Done when:** the authorization matrix passes in CI, scans are
clean, and a second team member has ticked off S1–S22 and reviewed
the threat model.

### Phase 7 — Launch readiness
Everything outside the code itself that a real deployment to
university users needs. Comes after the security review so the
hosting setup includes the S16 headers, CORS and rate limits.

**7a — Smoke test first** (moved here from Phase 8 on 2026-11-11, so
nothing is deployed or demoed without proof the main journey works):
a Playwright test signs in, plays a case, submits and checks the score
and stats, in CI on every PR against a fresh local Supabase. It takes
`BASE_URL`, so the same test checks staging after each deploy (7b).
**Done when:** the smoke test runs in CI.

**7b — Launch readiness:**

- **Hosting & deployment** — pick a host (§9), container or build
  config committed to the repo, HTTPS, separate staging and
  production environments with their own secrets, a written deploy
  and rollback procedure; a deploy only counts once the 7a smoke test
  passes against staging
- **Monitoring** — error tracking for client and API (no tokens or
  personal data sent, per S20), an uptime check on `GET /health`,
  and an alert that reaches a team member
- **Backups & recovery** — confirm the database backup schedule on
  the chosen plan, write down how to restore, and do one test
  restore into staging
- **Legal pages** — a privacy policy (what we store, why, for how
  long, how to delete it — matches S21) linked from sign-up and the
  footer; disclaimer and terms checked by a partner or legal
  advisor (§9)
- **Accessibility audit** — target WCAG 2.2 AA. axe already runs per
  page; add the manual checks it can't do: screen reader (NVDA and
  VoiceOver) through sign-in, play, author and review; keyboard-only
  pass (tab order, visible focus, focus in and out of dialogs, no
  traps); 200% zoom and 320 px reflow; reduced motion. Publish an
  accessibility statement (required for UK public-sector use)
- **Repo hygiene** — LICENSE, SECURITY.md (how to report a
  vulnerability), PR template with the "Done when" checklist, and
  branch protection on `main` requiring CI and one approving review

**Non-code, tracked here:** every case shown to users outside the
team has a recorded clinical sign-off (the seed cases are still
marked TODO).

**Done when:** a staging deploy is live over HTTPS with monitoring
and a tested restore, the privacy policy and accessibility statement
are published, and `main` is protected.

### Phase 8 — Polish
- Error states, loading states
- Bring the main bundle back under Vite's 500 kB warning (more
  lazy-loaded routes)
- (The Playwright smoke test moved to Phase 7a.)

**Done when:** every page has designed error and loading states and
the build gives no bundle-size warning.

## 9. Open decisions

| Decision | Proposal | Needed by |
|---|---|---|
| Server language | **Decided 2026-10-20:** Python (FastAPI, psycopg, PyJWT, pydantic; uv for packages) — the language the team is most comfortable with. Replaces Node + Express from the approved plan; the API contract, schema and client are unchanged | Phase 3 |
| DB access layer | **Decided 2026-10-18:** plain SQL migrations, run by the Supabase CLI (`npx supabase db reset`); queries in plain parameterised SQL (`pg`, now psycopg 3) | Phase 1 |
| Scoring values | **Decided 2026-10-19:** pool of 500 / 1000 / 1500 by difficulty; investigation 1–2 moves + 5% of the pool, ARIA 2 moves + 15%, 1–2 free hints per case; correct = remaining pool + 2% per move left, × 0.8 / 1 / 1.2 for Unsure / Reasonably Confident / Certain; wrong = 0, then retry at 75% and 50% (a wrong Certain burns a retry) or reveal; an empty pool fails the attempt. Values live in `server/app/domain/rules.py` | Phase 2 |
| Starting moves per case | **Decided 2026-10-18:** per-case column, default 10 | Phase 1 |
| Hosting | Not needed until a demo is shared outside the team. Must support HTTPS, separate staging/production, and database backups with a restore path | Phase 7 |
| How players join an org | **Decided 2026-11-02:** a **join code** per university (8 characters, rotatable by its org admin), typed on the player's profile — works with any email, matching open sign-up. Rejected: email invites (need a mailer and a pending-invite table), email-domain auto-join (fails for personal emails) | Phase 5 |
| Review of org-only cases | **Decided 2026-11-02:** a university's org admin approves its own org-only cases; publishing to the public library needs an internal admin, who can also review anything (§6) | Phase 5 |
| Styling approach | **Decided 2026-10-14:** Tailwind for both, installed through npm/Vite (not the prototype's CDN script) | Phase 0 |
| Disclaimer & terms wording | Draft in-house, ideally checked by a university partner or legal advisor before any external launch | Phase 4 |
| Account deletion & retention | **Decided 2026-11-03:** hard delete (cases stay as "Deleted user"); 2 years unused → deleted after a 30-day email warning; deleting needs the password typed in the last 10 minutes. Done through narrow database functions, never a service-role key in the API (S18) | Phase 6 |
| Production origins | **Decided 2026-11-03:** app and API on one origin (`/api` via the host's proxy), so the API has no CORS at all | Phase 7 |

## 10. Out of scope (for now)

Native / installable app or offline play · multiplayer · payments ·
instructor grading view · community case authoring (anyone writing
cases, as opposed to our team and partners) · AI questioning tool
(ARIA, FR-10) beyond a stub action.

## 11. Workflow

- Each phase is built on its own branch off `main` (e.g.
  `feat/phase-0-scaffold`) and merged through a PR once its "Done
  when" criteria are met and a teammate has reviewed it.
- Open the PR as a **draft** early so progress is visible; mark it
  ready for review when the phase is complete.
- Small commits, Conventional Commit prefixes (`feat:`, `fix:`, …).
- Files stay within 80 columns.
