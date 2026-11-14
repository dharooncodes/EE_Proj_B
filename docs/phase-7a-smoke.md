# Phase 7a — Smoke Test: What Was Done

**Branch:** `feat/phase-7a-smoke` · **Date:** 2026-11-11
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §8 Phase 7

Before anything is deployed or shown to a partner, one automated test
now plays the game the way a person would, in a real browser, against
the real API and database.

**Done when:** the smoke test runs in CI. It runs in the new `e2e`
job on every pull request and every push to `main`.

---

## TL;DR

- **What it checks:** sign in as a player → open Internal Medicine →
  start "The Man Who Couldn't Stop Coughing" → check the drug chart
  (evidence count goes to 1) → choose Adverse Drug Reaction,
  reasonably confident → confirm → "Correct diagnosis" with a score
  above 0 → the Cases page total goes up by exactly that score.
- **Run it locally:** `npx supabase start`, `npx supabase db reset`,
  `npm run build`, then `npm run test:e2e`. Playwright starts the API
  (port 3000) and the preview server (4173) itself, or reuses them if
  they are already running. First time only:
  `npx -w e2e playwright install chromium`.
- **Run it against another site:** `BASE_URL=https://... SMOKE_EMAIL=...
  SMOKE_PASSWORD=... npm run test:e2e` — nothing is started locally.
- **Re-running:** a player gets 3 attempts per case, ever, so a second
  run on the same database fails with a message saying so. Reset the
  database, or (staging) run `e2e/reset-smoke-player.sql`.

## Decisions

| # | Decision | Alternatives | Why |
|---|---|---|---|
| D2 | Smoke test moves from Phase 8 to the start of Phase 7 | Keep it after launch | The partner demo *is* this journey; the same test becomes the "deploy worked" check on staging |
| D3 | Staging uses one dedicated smoke player, wiped before each run | New account per run; new account then deleted; CI only | 3 attempts per case would run out; sign-up per run needs staging to skip email confirmation and CAPTCHA |
| D4 | Staging uses Cloudflare's always-pass Turnstile test keys; production keeps real keys | Real keys on staging | Cloudflare may challenge the headless browser, making the test fail at random |
| D5 | Playwright Test (JavaScript) in its own `e2e/` workspace | pytest-playwright; tidy the old ad-hoc scripts | Built-in waiting, traces and reports; keeps Playwright out of the client's dependencies |
| D6 | CI runs the built client (`vite preview`) and the API, as locally | Build the production container now | The container is Phase 7b's design; the e2e job switches to it then |

## How it is built

- **`e2e/smoke.spec.js`** — the journey, in named steps so a failure
  report says which part broke. Elements are found by role and
  accessible name ("Start case: …", the "Evidence collected (1)"
  region), not test IDs, so a control without a proper label can't be
  found either. The answer chips hide their radio input visually, so
  the test clicks the label, as a person does, then checks the radio
  is selected.
- **Waiting, not sleeping:** after a submit the Cases page shows the
  cached total for a moment, then the refetched one. The test waits
  for the expected total instead of reading it once.
- **`e2e/playwright.config.js`** — Chromium only, one worker, **no
  retries** (a flaky smoke test gets fixed, not retried into passing),
  trace and screenshot kept on failure. Without `BASE_URL` it starts
  the local servers.
- **CI `e2e` job** — starts Supabase, copies the local `.env`
  templates (only the public local anon key comes from the running
  stack), builds the client, installs Chromium and runs the test. On
  failure the report, trace and screenshot are uploaded for 7 days.
- **`e2e/reset-smoke-player.sql`** — deletes the smoke player's
  attempts (actions, notes, questions and submissions cascade). Run
  with `psql -v smoke_email=...`. Wired into the staging deploy in 7b;
  never run against production.

## Verification

- Passes from cold (no servers running) and with servers already up.
- **Mutation checks** — each break was made by hand, the test run,
  then the change undone:

| Break | Caught |
|---|---|
| Confirm dialog's Submit does nothing (client) | ✓ |
| Correct diagnoses score 0 (server scoring) | ✓ |
| Every sign-in token rejected (wrong audience) | ✓ |
| Stats endpoint always reports a total of 0 | ✓ |

- The reset script was run on the local database after a full run;
  the next run passed again.

## Left for Phase 7b

- Staging needs a smoke player account and a case the test can play
  (decided with the staging content in 7b).
- The deploy workflow runs the reset script, then this test against
  staging; the e2e job switches to the production container.
