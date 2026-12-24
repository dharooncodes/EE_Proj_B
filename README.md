# Diagnosis Unknown

**Clinical Reasoning Game**

Diagnosis Unknown is an interactive, browser-based clinical reasoning game
that puts players in the shoes of a medical investigator. Players must
diagnose complex patient cases by reviewing medical histories, unlocking
evidence, and managing limited resources (moves) to reach the correct
medical conclusion.

> Educational simulation only — not medical advice.

## 🌟 Key Features

- **Interactive Patient Story:** Scroll through a dynamic timeline of
  patient interactions, nurse notes, and doctor observations.
- **Evidence Workspace:** A dashboard to track symptom timelines, key
  symptoms, medications, and underlying clinical context.
- **Resource Management:** Players get a limited number of "moves" to spend
  on investigation actions such as ordering ECGs, reviewing blood results,
  or interviewing the patient.
- **Expert Assistance:** Free hints from a senior consultant (one or
  two per case).
- **Risk & Reward Scoring:** Submit a diagnosis by choosing a hypothesis
  category and a confidence level. High confidence earns more when right
  and costs more when wrong.
- **Persistent Progress:** Track your score and streak, and save a case to
  return to later.

## 🚀 Getting Started

### Prerequisites

- **Node.js 20 or newer** (CI uses Node 24) — the React client and
  repo tooling
- **[uv](https://docs.astral.sh/uv/getting-started/installation/)** —
  installs Python 3.13 and the API server's packages for you
- **Docker Desktop**, running — needed for the local Supabase database and
  auth stack

### Setup

```bash
git clone https://github.com/dharooncodes/EE_Proj_B.git
cd EE_Proj_B
npm install                               # client + repo tooling
uv sync --directory server                # Python + server packages
cp server/.env.example server/.env        # Windows: copy ...
cp client/.env.example client/.env        # then paste the anon key
npx supabase start                        # first run downloads images
```

`npx supabase status` prints the local `ANON_KEY`; paste it into
`client/.env` as `VITE_SUPABASE_ANON_KEY`. Sign-up and sign-in use a
Cloudflare Turnstile CAPTCHA; locally it runs on Cloudflare's public
test keys (already in `client/.env.example` and
`supabase/config.toml`), which always pass but need internet access.

Run `npm install` from the repo root only. The API server is a Python
project in `server/` (`pyproject.toml` + `uv.lock`); `uv sync` creates
its virtual environment in `server/.venv`.

### Running

```bash
npm run dev
```

| What | URL |
|---|---|
| Client (React) | http://localhost:5173 |
| API server (FastAPI) | http://localhost:3000 — try `/health`, or `/docs` for interactive API docs (local only, `API_DOCS=1`) |
| Supabase Studio (database browser) | http://127.0.0.1:54323 |
| Mailpit (catches local sign-up and retention emails) | http://127.0.0.1:54324 |

Stop the database with `npx supabase stop` when you're done. After
pulling Phase 6, run `npx supabase stop` and `npx supabase start` once
so Mailpit's SMTP port (54325) is exposed. Do the same after any change
to `supabase/config.toml`, which is only read at start.

### Database

The schema lives in `supabase/migrations/` (plain SQL, applied in
order) and local sample data in `supabase/seed.sql`. See
[supabase/README.md](supabase/README.md) for how the database is meant
to work. One command rebuilds the local database from scratch:

```bash
npx supabase db reset        # drop, re-apply all migrations, re-seed
```

Local test accounts (password `diagnosis-local`, local only):

| Email | Role | Organisation |
|---|---|---|
| admin@example.com | admin | Diagnosis Unknown |
| author@example.com | author | Northfield University Medical School |
| player@example.com | player | none — sees the public library only |
| student@example.com | player | Northfield — also sees its org-only case |
| orgadmin@example.com | org_admin | Northfield — reviews, manages members |
| southbank-author@example.com | author | Southbank University |

Join codes: Northfield `NRTH-FD26`, Southbank `STHB-NK27`.

To add a schema change, create a new migration file
(`npx supabase migration new <name>`) — never edit one that's already
on `main`.

### Scripts (run from the repo root)

| Command | Does |
|---|---|
| `npm run dev` | Client and server together, with live reload |
| `npm test` | Client tests (Vitest) and server unit tests (pytest) — no database needed; the server part fails below 100% coverage of `server/app/domain` |
| `npm run test:db` | Database and API integration tests — needs `npx supabase start` |
| `npm run test:e2e` | Browser smoke test of the player journey (Playwright) — needs `npx supabase start`, a fresh `npx supabase db reset` and `npm run build`; starts the API and preview server itself. First time: `npx -w e2e playwright install chromium` |
| `npm run lint` | ESLint on the client and e2e tests, ruff on the server |
| `npm run format` | Format everything (Prettier + ruff) |
| `npm run format:check` | Check formatting without changing files |
| `npm run build` | Production build of the client |

CI runs formatting, lint, tests, build, the browser smoke test, a
dependency audit and a secret scan on every pull request.

### Security

- **[docs/threat-model.md](docs/threat-model.md)** — what could go
  wrong, what stops it and the test that proves it.
- **[docs/security-checklist.md](docs/security-checklist.md)** — the
  S1–S22 checks a reviewer runs before a release.
- **Retention job** (S21): `cd server && uv run --env-file .env
  python -m app.jobs.retention --dry-run` shows what the daily job
  would do (its settings are in `server/.env.example`; copy any you're
  missing into `server/.env`). It is not scheduled yet: that is a
  launch task (Phase 7b).

## 🗂️ Project Layout

```
client/      React app (Vite + Tailwind)
server/      Python API (FastAPI) — app/, tests/, tests_db/
supabase/    Local Supabase config (auth settings live here)
e2e/         Playwright smoke test of the player journey
docs/        Notes for each finished phase
```

## 🛠️ Architecture & Plan

The game screen is divided into three panels:

1. **Patient Story (left):** the patient file, vitals, history and a
   timeline of events.
2. **Case Workspace (centre):** investigations and their results, the
   symptoms found so far, and the player's notes.
3. **Decision Panel (right):** moves and points left, hints, and the
   diagnosis — a hypothesis category plus a confidence level.

- **[BUILD_PLAN.md](BUILD_PLAN.md)** — architecture, data model, security
  measures (S1–S22) and the phase-by-phase build order.
- **[FNFR.md](FNFR.md)** — functional and non-functional requirements.

## 🤝 Contributing

Each build phase gets its own branch off `main` (e.g.
`feat/phase-1-schema`) and a pull request, merged after CI passes and a
teammate has reviewed it. Keep lines within 80 columns and never commit a
real `.env` file.


