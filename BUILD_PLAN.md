# Diagnosis Unknown — Build Plan

**Branch:** `feat/tier2-scaffold`
**Status:** Proposed — awaiting team approval before code lands
**Requirements:** see [`FNFR.md`](FNFR.md)
**Visual reference:** [`index.html`](index.html) (static prototype)

This document is the plan for turning the static prototype into a
working web app. It is the first commit on this branch so the PR
explains itself; every later commit should map to a phase below.
If the plan is rejected, the branch is closed and `main` is untouched.

---

## 1. Goal

A browser game for medical trainees: open a patient case, spend a
limited number of **moves** on investigations, then submit a
**hypothesis category + confidence level** for a risk/reward score.
Our team authors the first cases; university partners author their
own later, behind a review step.

## 2. Architecture

```
Browser (React SPA)
  three-panel player UI + role-gated authoring screens
  holds a Supabase Auth session (JWT) — nothing else
        │  REST + Authorization: Bearer <jwt>
        ▼
API server (Node + Express)            <- the code we write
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
| Backend | Node 20+ + Express | |
| Database | Postgres via Supabase | Local dev via Supabase CLI (Docker) |
| Auth | Supabase Auth | API verifies JWTs; no custom password handling |
| DB access | `pg` + plain SQL migrations | **Proposed** — see §8 |
| Unit / integration tests | Vitest + Supertest | |
| E2E | Playwright | One smoke test |
| CI | GitHub Actions | Lint + tests on every PR |

## 4. Repository layout

```
EE_Proj_B/
├── client/                 React app (Vite)
│   └── src/
│       ├── components/     panels, tabs, decision form
│       ├── pages/          Play, CaseList, Authoring, Login
│       └── api/            fetch wrappers that attach the JWT
├── server/
│   └── src/
│       ├── domain/         pure logic: scoring, moves, case status
│       ├── routes/         Express routers
│       ├── middleware/     auth (JWT), role/org guards, errors
│       ├── db/             pool, queries
│       └── app.js          Express app (exported for tests)
│   ├── migrations/         numbered .sql files
│   ├── seeds/              one internal org + one sample case
│   └── test/               unit + integration
├── e2e/                    Playwright smoke test
├── .github/workflows/      CI
├── index.html              prototype (kept as reference until Phase 4)
├── FNFR.md
└── BUILD_PLAN.md
```

npm workspaces at the root so `npm install` / `npm test` cover both
`client` and `server`.

## 5. Data model

**Content & access**

| Table | Key columns |
|---|---|
| `organizations` | id, name, type (`internal` / `university`) |
| `users` | id (= Supabase Auth user id), organization_id, role (`admin` / `author` / `player`) |
| `hypothesis_categories` | id, name (shared lookup) |
| `cases` | id, organization_id, title, status, difficulty, category, correct_category_id, starting_moves |
| `timeline_events` | case_id, source (patient/nurse/doctor), occurred_at, text |
| `symptoms` | case_id, name, is_key_symptom, revealed_by (action id, nullable) |
| `investigation_actions` | case_id, label, cost, result |

**Player progress**

| Table | Key columns |
|---|---|
| `player_sessions` | id, user_id, case_id, status, moves_remaining, started_at, completed_at |
| `session_actions` | session_id, investigation_action_id, spent_at (append-only) |
| `session_notes` | session_id, text, created_at |
| `submissions` | session_id (**unique**), hypothesis_category_id, confidence_level, score_delta, submitted_at |
| `player_stats` | **view** over `submissions`: total_score, current_streak, cases_completed |

## 6. Access rules

| Role | Can |
|---|---|
| `admin` | Everything, across all organizations; approves reviews |
| `author` | Create/edit cases in **their own org** only, while `draft` |
| `player` | Read `published` cases; read/write **only their own** sessions, notes, submissions |

Enforced in the API (`middleware/`), backed by RLS policies. Instructor
view is deferred.

**Case lifecycle:** `draft → in_review → published`. Only an admin can
publish. Editing a published case requires unpublishing back to
`draft` first.

## 7. Phases

Each phase ends with its tests passing and a short demo in the PR.
Phases 0–5 each carry a **Security** line: checks that belong to
that phase and are cheaper to do then than to retrofit. Phase 6 is
a dedicated review that verifies all of them together.

### Phase 0 — Scaffold
- npm workspaces, Vite client, Express server with `GET /health`
- ESLint + Prettier, `.gitignore`, `.env.example`
- Supabase CLI local stack; README "Getting Started" rewritten to match
- CI workflow running lint + tests

**Security:** `.env` git-ignored from the first commit; secret
scanning (gitleaks) and `npm audit` in CI; Dependabot enabled.

**Done when:** `npm run dev` serves the client and `/health` returns
200; CI is green.

### Phase 1 — Schema & seed data
- Migrations for every table in §5, plus the `player_stats` view
- Constraints: unique `submissions.session_id`, status/role enums,
  `moves_remaining >= 0`
- Seed: one internal org, one admin, one player, one published case
  built from the prototype's content

**Security:** RLS enabled on every table; the API connects with a
least-privilege database role, not the Supabase service role.

**Done when:** a fresh database migrates + seeds from one command.

### Phase 2 — Domain logic (pure functions, no I/O)
- `spendMove(session, action)` — rejects if not enough moves or the
  action was already taken; returns the new state
- `scoreSubmission({ isCorrect, confidence })` — reads from a
  scoring table (values TBD, see §8)
- `transitionCaseStatus(current, next, role)` — enforces the
  lifecycle in §6

**Security:** the server is the only source of truth for moves and
score — these functions never trust a client-supplied count or
score.

**Done when:** unit tests cover every branch of all three.

### Phase 3 — Player API
- JWT-verification middleware; role/org guard helpers
- `GET /cases` (published only), `GET /cases/:id`
- `POST /sessions` (start or resume), `GET /sessions/:id`
- `POST /sessions/:id/actions` — spends a move, returns the result
- `POST /sessions/:id/notes`
- `POST /sessions/:id/submission` — locks the session, stores score
- `GET /me/stats`

**Security:** JWT signature, expiry and audience verified on every
request; every request body validated against a schema; SQL is
parameterized only; player responses never include
`correct_category_id` or results/symptoms the player hasn't
unlocked yet (answer leakage).

**Done when:** integration tests against local Postgres prove a
player cannot read or write another player's session.

### Phase 4 — Player UI
- Login page (Supabase Auth)
- Case list, then the three-panel play view rebuilt as components
  from `index.html`: Patient Story, Case Workspace (Clues / Data /
  Hypothesis tabs), Decision Panel
- Save & Exit resumes the same session

**Security:** only the Supabase anon key ships to the browser; no
`dangerouslySetInnerHTML` on case or note text.

**Done when:** a player can finish the seeded case in the browser.

### Phase 5 — Authoring & review
- API: case CRUD for authors (own org, drafts only), submit for
  review, admin approve/reject/unpublish
- UI: case editor (timeline, symptoms, actions, correct category),
  admin review queue

**Security:** org scope is taken from the authenticated user, never
from the request body; every case status change records who made
it and when.

**Done when:** an author in org A cannot see or edit org B's cases
(integration test), and a new case can go draft → published.

### Phase 6 — Security review
A dedicated pass once every endpoint exists, before the app is
shown to anyone outside the team.

- **Threat model** — a short written review of the main risks:
  cross-org access, players reading the answer early, tampering with
  moves or score, double submission, stolen or forged tokens
- **Authorization matrix test** — every endpoint × every role ×
  own/other org/other user, with the expected allow/deny, run as
  integration tests in CI
- **RLS check** — try direct database access with a player's JWT and
  confirm it is denied
- **HTTP hardening** — security headers (`helmet`), CORS allowlist
  of our own origins only, rate limits on session, action and
  submission endpoints, request body size limit
- **Errors and logging** — no stack traces in API responses; tokens
  and personal data never written to logs
- **Dependencies and secrets** — no high/critical `npm audit`
  findings; secret scan clean across full git history
- **Privacy** — only the trainee data we need is stored; agree a
  retention period and an account-deletion path with the team

**Done when:** the authorization matrix passes in CI, audit and
secret scans are clean, and a second team member has reviewed the
threat model and checklist.

### Phase 7 — End-to-end & polish
- Playwright smoke test: log in → play case → submit → see score
- Error states, loading states, basic accessibility pass

**Done when:** the E2E test runs in CI.

## 8. Open decisions

| Decision | Proposal | Needed by |
|---|---|---|
| DB access layer | `pg` + plain SQL migrations — keeps queries visible and is closest to the data model. Alternative: Prisma (generated client, less SQL) | Phase 1 |
| Scoring values | Confidence × correctness table, e.g. Unsure ±1, Reasonably Confident +2/−2, Certain +3/−4 — placeholder only | Phase 2 |
| Starting moves per case | Per-case column, default 10 | Phase 1 |
| Hosting | Not needed until a demo is shared outside the team | After Phase 4 |

## 9. Out of scope (for now)

Native / installable app or offline play · multiplayer · payments ·
instructor grading view · public case authoring · AI questioning tool
(ARIA, FR-10) beyond a stub action.

## 10. Workflow

- All work lands on `feat/tier2-scaffold` via a **draft PR** into
  `main`; it is marked ready and merged only after team sign-off.
- Small commits, Conventional Commit prefixes (`feat:`, `fix:`, …).
- Files stay within 80 columns.
