# Phase 0 — Scaffold: What Was Done

**Branch:** `feat/phase-0-scaffold` · **PR:** #2 · **Date:** 2026-10-14
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §8, Phase 0

This note explains what Phase 0 set up, why each piece is there, and
what changes for you when you work in the repo. No game features are in
this phase — it's the foundation every later phase builds on.

---

## TL;DR

- The repo is now a real project: a **React client** and an **Express
  API server**, managed together as npm workspaces.
- `npm run dev` starts both. The API has one endpoint, `GET /health`,
  with automated tests.
- A **local Supabase** (database + login system) runs in Docker, with
  the password and email-verification security settings from the plan.
- **CI** runs on every pull request: formatting, lint, tests, build, a
  vulnerability check on our packages, and a scan for leaked secrets.
- Phase 0's "Done when" criteria are all met, verified locally and in
  CI.

---

## 1. Getting it running

You need **Node.js 20+** and **Docker Desktop** (running).

```bash
git checkout feat/phase-0-scaffold   # or main, once merged
npm install                          # from the repo root ONLY
cp server/.env.example server/.env   # Windows: copy ...
npx supabase start                   # first run downloads images
npm run dev
```

| What | Where |
|---|---|
| Client (React) | http://localhost:5173 |
| API server | http://localhost:3000/health → `{"status":"ok"}` |
| Supabase Studio (browse the database) | http://127.0.0.1:54323 |
| Mailpit (sign-up emails land here locally) | http://127.0.0.1:54324 |

Stop the database with `npx supabase stop` when you're done.

---

## 2. What was built

### 2.1 Repository layout

```
EE_Proj_B/
├── client/              React app (Vite + Tailwind)
├── server/              Express API
│   ├── src/app.js       builds the app (routes, middleware)
│   ├── src/server.js    starts it on a port
│   └── test/            automated tests
├── supabase/            local Supabase config
├── .github/             CI workflow + Dependabot
├── docs/                notes like this one
├── index.html           landing page prototype (reference only)
└── homepage.html        game screen prototype (reference only)
```

The two HTML prototypes are untouched. They stay as visual references
until Phase 4 rebuilds them as real React pages.

### 2.2 npm workspaces — one install for everything

`client/` and `server/` each have their own `package.json`, but the
root `package.json` declares them as **workspaces**. That means:

- **One** `npm install` at the root installs both.
- **One** `package-lock.json` (at the root) pins every version.
- Root scripts run across both: `npm test`, `npm run lint`, etc.

> ⚠️ Don't run `npm install` inside `client/` or `server/` — it
> creates a second lockfile. To add a package to one side, run from the
> root: `npm install <package> -w server`.

### 2.3 Client — React + Vite + Tailwind

- **Vite** runs the dev server and builds the production bundle.
  Saving a file updates the browser instantly without a reload.
- **Tailwind v4** is installed through npm and the Vite plugin. The
  landing page prototype loads Tailwind from a CDN script; that's fine
  for a mock-up but slow in production and incompatible with the
  security headers planned in S16, so the real app builds the CSS
  ahead of time instead.
- The client currently shows Vite's starter page (with one Tailwind
  heading as proof it works). It gets replaced in Phase 4.

### 2.4 Server — Express API

- **Express 5** (the current major version — it catches errors in
  async route handlers automatically, which Express 4 didn't).
- The app is built in `createApp()` and started separately in
  `server.js`. This split lets tests run the app without opening a
  network port.
- `GET /health` returns `{"status":"ok"}`. It's how CI, hosting and
  monitoring check the server is alive.
- Small security defaults from day one: JSON request bodies are capped
  at 100 KB (part of S13), and the `X-Powered-By: Express` header is
  removed so we don't advertise our framework.
- The dev script restarts the server on save and loads `server/.env`
  automatically, using Node's built-in features (no extra packages).

### 2.5 Tests

- **Vitest** runs the tests; **Supertest** sends real HTTP requests to
  the app in memory.
- Two tests on `/health`: correct response, and no `X-Powered-By`
  header.
- Run with `npm test` from the root.

### 2.6 Code quality — ESLint and Prettier

| Tool | Job | Example |
|---|---|---|
| **ESLint** | Finds likely **bugs** | unused variables, wrong React hook usage |
| **Prettier** | Fixes **formatting** only | quotes, spacing, line wrapping |

- ESLint has a separate config per workspace — browser rules for the
  client, Node rules for the server.
- Prettier has one config at the root: no semicolons, double quotes,
  80-column lines. It doesn't touch Markdown files or the HTML
  prototypes.
- A `.gitattributes` file makes git use the same line endings (LF) on
  Windows and Mac, so formatting checks and diffs don't flip-flop
  between machines.

### 2.7 Supabase local stack

Supabase (our managed database + login system) runs locally in Docker
via the Supabase CLI, which is installed as a project dependency so
everyone uses the same version. Its settings live in
`supabase/config.toml`, committed to git so changes are reviewed in PRs.

Security settings applied (see BUILD_PLAN §7):

| Setting | Value | Plan item |
|---|---|---|
| Minimum password length | 8 characters | S1 |
| Email confirmation before first sign-in | On | S4 |
| Re-login required to change password | On | S4 |

These were **tested against the running stack**, not just configured:
signing up with a 7-character password is rejected with
`weak_password`, and new accounts are not auto-confirmed.

Services the app doesn't use (realtime, file storage, edge functions,
analytics) are switched off to keep the local Docker stack lighter.

> The same settings must be applied in the hosted Supabase project's
> dashboard before launch — `config.toml` only controls the local
> stack.

### 2.8 CI — automatic checks on every PR

`.github/workflows/ci.yml` runs on every pull request and every push to
`main`. Three jobs run in parallel:

| Job | What it does | Plan item |
|---|---|---|
| `checks` | Formatting, lint, tests, client build | — |
| `audit` | Fails if any package has a **high/critical** known vulnerability | S19 |
| `secrets` | Scans the **entire git history** for leaked keys or passwords (gitleaks) | S17 |

- CI's GitHub token is **read-only**. The secrets job gets one extra
  read permission it needs (see §4).
- **Dependabot** opens a PR each week when our packages or CI actions
  have updates.

Current result: all three jobs pass; gitleaks scanned all commits and
found no leaks.

### 2.9 README

The old "Getting Started" section was generic boilerplate (wrong port,
wrong repo URL, no mention of Docker). It now has the real setup steps,
service URLs, scripts, and links to BUILD_PLAN.md and FNFR.md. The ARIA
feature line was removed because the plan puts ARIA out of scope.

---

## 3. What changes for you

- **Install from the root only** (`npm install`, or `-w client` /
  `-w server` for one side).
- **Run `npm run format` before committing**, or CI's format check
  fails. `npm run lint` and `npm test` are worth running too.
- **Never commit `server/.env`.** It's git-ignored; only
  `server/.env.example` (a template with no real values) is tracked.
  CI's secret scan would flag a leaked key — and a key in git history
  stays there even if a later commit deletes it.
- **Double-check package names before installing.** Attackers publish
  malware under misspellings of popular packages ("typosquatting").
- **Work in a branch per phase** (`feat/phase-1-schema`, …) with a
  draft PR; merge after CI passes and a teammate reviews (BUILD_PLAN
  §11).

---

## 4. Decisions made and issues hit

| Topic | Decision / outcome |
|---|---|
| Styling (open decision in §9) | **Tailwind via npm**, matching the landing page prototype |
| Linter | **ESLint** (as in the plan), not oxlint — fuller React rules, one tool for client and server |
| Formatting style | Prettier: no semicolons, double quotes, 80 columns |
| Vite's client README | Removed — generic boilerplate; the root README covers setup |
| First CI run failed | Not a leak: gitleaks needs permission to list a PR's commits. Granted `pull-requests: read` to that one job only, keeping everything else minimal |
| Line endings | Added `.gitattributes` after spotting Windows line-ending conversion that would have broken the format check |

---

## 5. Not in this phase

No database tables, no login screens, no game logic yet. Those come in
the following phases:

| Phase | Builds |
|---|---|
| 1 | Database tables, constraints, RLS (S9), sample data |
| 2 | Game logic: spending moves, scoring, case review states |
| 3 | Player API endpoints |
| 4 | Real UI: landing page, sign-up/login, three-panel game screen |

**Decisions needed from the team before Phase 1:** the database access
layer (plain SQL with `pg` is proposed, vs Prisma) and the default
number of moves per case. See BUILD_PLAN §9.
