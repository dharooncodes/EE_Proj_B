# Security Checklist (S1–S22)

**For:** Daniyaal, as the Phase 6 second reviewer · **Plan reference:**
[BUILD_PLAN.md](../BUILD_PLAN.md) §7 · **Threat model:**
[threat-model.md](threat-model.md)

Phase 6 is only done when a team member other than the author has gone
through this list and approved the PR. You don't need to be a security
expert: each item says what it protects, the command to run, what
"pass" looks like, and what a failure would look like. Tick the box in
the PR description (or copy this list into a review comment) as you go.

## Before you start

```bash
git switch feat/phase-6-security
npm ci
cd server && uv sync && cd ..
npx supabase start            # Docker Desktop must be running
npx supabase db reset         # fresh database with the seed accounts
```

The database tests below need that local stack. All commands run from
the repo root unless they start with `cd`.

The two big tests cover many items at once, so run them first:

```bash
cd server && uv run pytest tests_db/test_authz_matrix.py -q
cd server && uv run pytest tests_db/test_rls_lockdown.py -q
```

**Pass:** `526 passed` and `13 passed` (the first count grows if
routes are added; the second checks every table inside each test).
**Failure:** any `FAILED` line names the route and the kind of user,
e.g. `GET /org/members as player: expected 403, got 200` — that would
mean a player can see a university's member list.

---

## A. Accounts & login

- [ ] **S1 · Passwords are handled by Supabase, not us** — protects
  passwords from leaking through our code.
  Run: `git grep -n -i "password" -- server/app supabase/migrations`
  **Pass:** the hits are only comments; `password_at` /
  `recent_password`, which hold *when* the password was typed (a
  timestamp from the token, never the password); the retention
  email's "we will never ask for your password"; and the SMTP login
  for our own mail server. **Fail:** a column, variable or log message
  holding a user's password.

- [ ] **S2 · Every API request proves who is making it** — stops
  anyone calling the API as someone else.
  Run: `cd server && uv run pytest tests/test_auth.py -q`
  **Pass:** all passed (forged, expired, wrong-issuer tokens → 401).

- [ ] **S3 · Roles come from our database, not from the user** —
  stops users giving themselves admin rights.
  Run: `cd server && uv run pytest tests/test_auth.py -q -k
  valid_token_returns_user_id` and the matrix above. **Pass:** a token
  claiming "admin" in its metadata yields only the user id; the role
  always comes from the database.

- [ ] **S4 · Sign-up can only create players** — stops self-made
  authors/admins and bot sign-ups.
  Run: `cd server && uv run pytest tests_db/test_api.py -q -k profile`
  and `tests_db/test_members_api.py`. **Pass:** all passed. Check by
  hand in `supabase/config.toml`: under `[auth.email]`,
  `enable_confirmations = true`; under `[auth.captcha]`,
  `enabled = true`.

## B. Who can see what

- [ ] **S5 · Universities only see their own cases** — Matrix rows
  `author read/save/delete/…` as `author2`: **404**.
- [ ] **S6 · Players only see their own progress** — Matrix rows
  `other's attempt/action/note…`: **404** for everyone.
- [ ] **S7 · Org-only cases stay hidden** — Matrix rows `org-only
  case` and `start org-only case`: **404** for `noorg`, `author2`.
- [ ] **S8 · Players can't see the answer early** —
  Run: `cd server && uv run pytest tests_db/test_api.py -q -k
  "briefing_has_no_answer or hidden"`. **Pass:** all passed (no answer
  in the briefing; hidden cases are 404).
- [ ] **S9 · The database has its own lock (RLS)** — stops anyone
  using the public Supabase key to read data directly.
  Run: the lockdown test above. **Pass:** `13 passed`, including
  `test_rest_api_returns_no_data_to_a_signed_in_player`.
  **Fail:** any table listed as readable or writable.

## C. Game integrity

- [ ] **S10 · The server decides moves and score** —
  Run: `cd server && uv run pytest tests -q` (domain rules, 100%
  covered). **Pass:** all passed.
- [ ] **S11 · One submission per attempt** —
  Run: `cd server && uv run pytest tests_db/test_schema.py -q -k
  submission`. **Pass:** a second submission is refused.
- [ ] **S12 · Cases are reviewed before trainees see them** —
  Run: `cd server && uv run pytest tests_db/test_author_api.py -q`.
  **Pass:** lifecycle tests pass; only admins publish public cases.

## D. Input & web security

- [ ] **S13 · All input is checked** —
  Run: `cd server && uv run pytest tests/test_errors.py -q`.
  **Pass:** bad bodies → 400, bodies over 100 kB → 413.
- [ ] **S14 · No SQL injection** —
  Run: `git grep -n -E 'f"""|f"select' -- server/app/db`
  **Pass:** every hit only builds in fixed SQL pieces (column lists,
  the shared visibility rule), never request text — request values
  always go in as `%s` / `%(name)s` parameters.
- [ ] **S15 · No script injection (XSS)** —
  Run: `npm run lint -w client`. **Pass:** no errors. The lint rule
  bans `dangerouslySetInnerHTML` and `innerHTML`.
- [ ] **S16 · Web server hardening** —
  Run: `cd server && uv run pytest tests/test_security.py
  tests/test_ratelimit.py -q` and `cd client && npx vitest run
  security-headers.test.js`. **Pass:** all passed (headers on every
  reply, no CORS, 429 after the limits, page CSP without
  `unsafe-inline`). Optional browser check: `npm run build -w client`,
  then `npx vite preview` in `client/`, open the site, and in DevTools
  → Network check `content-security-policy` on the page.

## E. Secrets & dependencies

- [ ] **S17 · Secrets never go into git** — CI's `secrets` job is
  green on the PR. **Pass:** "no leaks found". (A full-history scan on
  2026-11-04 covered 99 commits: no leaks.)
- [ ] **S18 · Each part gets only the access it needs** —
  Run: `cd server && uv run pytest tests_db/test_account_deletion.py
  -q -k "functions or reach or denied or mark"`. **Pass:** 14 passed;
  the API and the
  retention job can each call only their own functions; the job can
  touch nothing but its user columns. Check `client/.env.example`
  holds only the public anon key.
- [ ] **S19 · Third-party packages are kept safe** — CI's `audit` job
  is green. Locally: `npm audit --omit=dev` → `found 0
  vulnerabilities`; `cd server && uv run pip-audit` → `No known
  vulnerabilities`. Dev-only moderate findings (minimatch via eslint and
  eslint-plugin-jsx-a11y-x) are accepted and documented.

## F. Data & privacy

- [ ] **S20 · Errors and logs don't leak information** —
  Run: `cd server && uv run pytest tests/test_errors.py
  tests/test_security.py -q -k "unexpected or access_log"` and the
  matrix (its last test checks every log line written). **Pass:**
  all passed; 500s say only "Something went wrong".
- [ ] **S21 · We keep only the data we need** —
  Run: `cd server && uv run pytest tests_db/test_account_deletion.py
  tests_db/test_account_api.py tests_db/test_retention_job.py -q`.
  **Pass:** all passed. By hand: sign in as `player@example.com`,
  Profile → Delete account shows what goes and what stays. (Don't
  confirm unless you're happy to `npx supabase db reset` after.)
  Note: the retention job is built but **not scheduled** until
  Phase 7 hosting.
- [ ] **S22 · Disclaimer accepted at sign-up** —
  Run: `cd client && npx vitest run src/auth/AuthModal.test.jsx -t
  terms`. **Pass:** "needs CAPTCHA and terms" passes: sign-up can't
  finish without ticking the terms.
  Also run `npx vitest run src/play/Play.test.jsx -t "disclaimer
  strip"`. **Pass:** every case screen carries the "not medical
  advice" strip, and it opens the full text.

## Threat model

- [ ] I've read [threat-model.md](threat-model.md), and I accept the
  risks listed in its section 4 for a limited pilot (or I've raised
  the ones I don't in the PR).

**Signed off by:** ____________ **Date:** ____________
