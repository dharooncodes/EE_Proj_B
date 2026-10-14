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
- **Expert Assistance:** Spend moves to consult senior doctors.
- **Risk & Reward Scoring:** Submit a diagnosis by choosing a hypothesis
  category and a confidence level. High confidence earns more when right
  and costs more when wrong.
- **Persistent Progress:** Track your score and streak, and save a case to
  return to later.

## 🚀 Getting Started

### Prerequisites

- **Node.js 20 or newer** (CI uses Node 24)
- **Docker Desktop**, running — needed for the local Supabase database and
  auth stack

### Setup

```bash
git clone https://github.com/dharooncodes/EE_Proj_B.git
cd EE_Proj_B
npm install                               # installs client + server
cp server/.env.example server/.env        # Windows: copy ...
npx supabase start                        # first run downloads images
```

Run `npm install` from the repo root only — it's an npm workspace, so one
install and one `package-lock.json` cover both `client/` and `server/`.

### Running

```bash
npm run dev
```

| What | URL |
|---|---|
| Client (React) | http://localhost:5173 |
| API server (Express) | http://localhost:3000 — try `/health` |
| Supabase Studio (database browser) | http://127.0.0.1:54323 |
| Mailpit (catches local sign-up emails) | http://127.0.0.1:54324 |

Stop the database with `npx supabase stop` when you're done.

### Scripts (run from the repo root)

| Command | Does |
|---|---|
| `npm run dev` | Client and server together, with live reload |
| `npm test` | All tests (Vitest) |
| `npm run lint` | ESLint on client and server |
| `npm run format` | Format everything with Prettier |
| `npm run format:check` | Check formatting without changing files |
| `npm run build` | Production build of the client |

CI runs formatting, lint, tests, build, a dependency audit and a secret
scan on every pull request.

## 🗂️ Project Layout

```
client/      React app (Vite + Tailwind)
server/      Express API
supabase/    Local Supabase config (auth settings live here)
index.html   Landing page prototype (reference)
homepage.html  Game screen prototype (reference)
```

## 🛠️ Architecture & Plan

The game screen is divided into three panels:

1. **Patient Story (left):** chronological events and quick notes.
2. **Case Workspace (centre):** symptom timelines and evidence unlocking.
3. **Decision Panel (right):** choose a hypothesis, set confidence, submit.

- **[BUILD_PLAN.md](BUILD_PLAN.md)** — architecture, data model, security
  measures (S1–S22) and the phase-by-phase build order.
- **[FNFR.md](FNFR.md)** — functional and non-functional requirements.

## 🤝 Contributing

Each build phase gets its own branch off `main` (e.g.
`feat/phase-1-schema`) and a pull request, merged after CI passes and a
teammate has reviewed it. Keep lines within 80 columns and never commit a
real `.env` file.

## 📄 License

This project is licensed under the MIT License.
