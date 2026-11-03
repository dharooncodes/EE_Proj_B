# Phase 6 — Security Review: What Was Done

**Branch:** `feat/phase-6-security` · **Date:** 2026-11-04
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §7 (S1–S22),
§8 Phase 6 · **Also:** [threat-model.md](threat-model.md),
[security-checklist.md](security-checklist.md)

Phase 6 builds the last two security items, S16 (web server hardening)
and S21 (keeping only the data we need), and then checks every item
S1–S22 together before anyone outside the team uses the app.

**Done when:** the authorization matrix passes in CI, scans are clean,
and a second team member has ticked off S1–S22 and reviewed the threat
model. The matrix (366 checks) and the database lockdown (141 checks)
run in CI's `database` job; the scans are clean (below). The last part
is Daniyaal's review of the checklist and this PR.

---

## TL;DR

- **Delete your account:** Profile → Delete account. The dialog says
  what goes and what stays, asks you to type "delete", and asks for
  your password again (with the CAPTCHA) if you signed in more than 10
  minutes ago. Your cases stay, shown as written by "Deleted user".
- **Two-year retention:** accounts unused for 2 years are deleted,
  after a plain-text warning email 30 days before. Abandoned sign-ups
  go after 30 days, and Supabase's sign-in audit rows after 90 days.
  The job is built and tested, and gets scheduled in Phase 7.
- **Hardening:** strict security headers on every API reply, a
  content security policy (CSP) for the app page, no CORS at all, and
  rate limits (429 + Retry-After).
- **Proof:** an authorization matrix calls every route as seven kinds
  of user; a lockdown test proves the browser's Supabase roles can do
  nothing with our data. They found no access gaps, and one database
  default that was fixed (§6).

## 1. Trying it

```bash
npx supabase stop && npx supabase start   # exposes Mailpit's SMTP port
npx supabase db reset                      # new migration + seed
npm run dev                                # http://localhost:5173
```

| Try | What happens |
|---|---|
| Sign in as `player@example.com`, Profile → Delete account | The dialog; type `delete` to enable the button. Confirming really deletes the seed player (`db reset` brings it back) |
| Same, after signing in 10+ minutes ago | The dialog asks for your password and the CAPTCHA first |
| `admin@example.com` deletes their account | Refused: "You're the only internal admin. Make another user an internal admin…" |
| `cd server && uv run --env-file .env python -m app.jobs.retention --dry-run` | Prints what the job would do (job settings from `.env.example`, §5) |
| Mailpit at http://127.0.0.1:54324 | Warning emails sent by the job land here |
| `npm run build -w client && cd client && npx vite preview` | The production build under its real CSP (open DevTools → Console: no CSP errors) |

## 2. Account deletion (S21)

**Database.** The API's role still can't touch Supabase's `auth`
tables. Instead a migration adds a private schema, `app_private`, with
functions that run as their owner (definer functions) and can each do
one thing:

| Function | Called by | Does |
|---|---|---|
| `delete_account(id)` | API only | Deletes the sign-in account and its auth audit rows; cascades remove the profile, attempts, notes, submissions and own role history. Refuses the last internal admin (`DU001`) |
| `delete_inactive_account(id)` | Retention job only | The same, but only if the user is **still** idle 730+ days and was warned 30+ days ago (re-checked under a row lock) |
| `purge_orphan_auth_users(n)` | Retention job only | Sign-ups with no profile, older than 30 days (at most 500) |
| `trim_auth_audit()` | Retention job only | Auth audit rows older than 90 days |
| `lock_admins()` | API | One lock taken by everything that can remove an internal admin |

What stays: cases the user wrote (`created_by` becomes null and the
app shows "Deleted user"; `updated_at` is not bumped), review notes
they left, and others' role-change records (`changed_by` null).

**API.** `DELETE /me` → 204.

| Reply | When |
|---|---|
| 403 `REAUTH_REQUIRED` | The password wasn't typed in the last 10 minutes. Read from the token's `amr` claim, which Supabase keeps across refreshes (checked on the local stack: a refresh changes `iat` but not the `amr` time). 403, not 401, so the client doesn't sign the user out |
| 409 `LAST_ADMIN` | The caller is the only internal admin |
| 429 `RATE_LIMITED` | More than 5 tries an hour |

A token that outlives its account (for up to an hour) gets 401
`ACCOUNT_DELETED` on any request: when a profile is missing, the API
asks `app_private.account_exists` whether the sign-in account is still
there, so it can tell a new user who hasn't finished signing up (403
`PROFILE_REQUIRED`) from a deleted one. Every other device is
therefore signed out with "This account has been deleted." instead of
"session expired", and `POST /me` can't recreate the profile.

Internal admins changing roles (`PATCH /admin/users/{id}`) now take
the same lock and can't leave the platform with no internal admin,
even if two admins demote each other at the same moment.

## 3. Retention (S21)

- **Activity:** `users.last_active_at` is refreshed by the API at most
  once a day per user, on any signed-in request, with no extra
  database round trip on the other requests. Coming back clears a
  pending warning.
- **Rule** (`app/domain/retention.py`): warn once idle for more than
  700 days; delete when idle for more than 730 days **and** warned at
  least 30 days ago; never touch the last internal admin. The same
  periods are fixed inside the SQL functions, so the job can't widen
  them, and the DB tests take them from the Python module, so the two
  can't drift apart.
- **Job:** `python -m app.jobs.retention [--dry-run]`, as its own
  login (`retention_job`: reads six user columns, marks warnings,
  calls three functions — nothing else). A warning is sent before it
  is recorded, so a failed send is retried next run; after three
  failed connections in a row the run stops sending (the mail server
  is down) instead of trying every address. A refused address doesn't
  drop the connection. Old audit rows are trimmed before the orphan
  purge, which then clears its whole batch in one pass. At most 500
  warnings and 500 deletions per run, longest idle first. Logs carry
  counts and error types only. Exit code 1 if any send failed.
- **Email:** plain text, from "Diagnosis Unknown", subject "Your
  Diagnosis Unknown account will be deleted on 4 December 2026"; the
  date, "sign in any time before then to keep it", the site address as
  plain text (no tracking link), what goes and what stays, and "we
  will never ask for your password by email".

## 4. Hardening (S16)

**API headers** on every reply the app produces, including 401, 404,
413, 429 and 500:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `no-referrer` |
| `Cross-Origin-Resource-Policy` | `same-origin` |
| `Cache-Control` | `no-store` |

Out of scope: Starlette's last-resort 500 after a reply has started,
and uvicorn's own protocol errors. HSTS comes from the HTTPS host
(Phase 7). `/docs` and `/openapi.json` only exist with `API_DOCS=1`.

**No CORS.** The app and API share an origin in production (decision
D3), so there is no CORS middleware; a test checks that another site's
preflight gets no `Access-Control-*` headers.

**Rate limits** (in memory, one process):

| Who | Limit |
|---|---|
| Requests with no valid token, per IP | 300 / minute |
| Signed in, per user | 120 / minute |
| Writes (POST/PUT/PATCH/DELETE), per user | 60 / minute |
| Join-code guesses, per user | 10 / hour |
| Account deletions, per user | 5 / hour |

Only requests *without* a valid token are limited per IP, so a whole
class behind one university IP isn't blocked once signed in. The
client IP is uvicorn's, which reads `X-Forwarded-For` only from a
trusted proxy (`--forwarded-allow-ips`); the Vite proxy now sends it.
If the key table fills up (100,000 keys), new keys get through rather
than blocking everyone. The client shows the server's "Too many
requests — try again in N seconds." and the editor keeps unsaved
changes after a 429.

**Page CSP** (`client/security-headers.js`), computed from the built
`index.html`:

```
default-src 'self'; script-src 'self' 'sha256-<theme script>'
https://challenges.cloudflare.com; frame-src
https://challenges.cloudflare.com; connect-src 'self' <Supabase URL>;
img-src 'self' data:; style-src 'self'; font-src 'self';
object-src 'none'; base-uri 'none'; form-action 'self';
frame-ancestors 'none'; upgrade-insecure-requests (HTTPS only)
```

plus `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
strict-origin-when-cross-origin` and a `Permissions-Policy` turning
off camera, microphone and location. `vite preview` sends them; the
build writes `dist/security-headers.json` for the host (needs
`VITE_SUPABASE_URL` at build time). ESLint bans
`dangerouslySetInnerHTML` and `innerHTML`.

**Logs (S20).** uvicorn's access log keeps method, path and status but
drops query strings (the admin user search carries email fragments)
and client IPs. Unexpected 500s log the error type and stack frames
only, never the message, which can contain personal data.

**Supabase Auth limits** (applied in the hosted dashboard in Phase 7):

| Setting | Local | Recommended for production |
|---|---|---|
| `sign_in_sign_ups` (per IP, 5 min) | 30 | ~200: a whole class signs in from one university IP; the CAPTCHA still stops bots |
| `token_refresh` (per IP, 5 min) | 150 | ~300, for the same reason |
| `token_verifications` (per IP, 5 min) | 30 | 30 |
| `email_sent` (per hour) | 2 | Set to what the chosen SMTP provider allows |

## 5. Settings

| Variable | Used by | Notes |
|---|---|---|
| `API_DOCS` | API | `1` serves `/docs` (local only) |
| `FORWARDED_ALLOW_IPS` | `python -m app` | Proxy IPs trusted for `X-Forwarded-For` (default `127.0.0.1`) |
| `JOB_DATABASE_URL` | Retention job | Its own login, a member of `retention_job` (locally `retention` / `job-local-dev`) |
| `SITE_URL` | Retention job | Shown in the warning email |
| `SMTP_HOST`, `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_STARTTLS` (true), `MAIL_FROM` | Retention job | Locally Mailpit: `127.0.0.1`, `54325`, STARTTLS `false` |

Production API command (Phase 7):

```
uvicorn app.main:build_app --factory --no-server-header \
  --proxy-headers --forwarded-allow-ips=<proxy address>
```

## 6. Checks (the "check the rest" part)

| Item | Result |
|---|---|
| Authorization matrix | 42 routes × 7 kinds of user, 366 checks, in CI. Each check uses a fresh account, so seed data is never touched; a guard fails if a route has no row. Breaking any of five access checks in the app (own-session filter, org scoping, staff, case visibility, org admin) makes it fail. **No access gaps found** |
| S9 lockdown | Every table, view and function in `public`, as `anon` and as `authenticated` with a player's claims, plus Supabase's REST API with a real player token: all refused. **Found one gap:** the Phase 1 migration's `alter default privileges in schema public revoke … from public` never removed PUBLIC's right to run new functions (per-schema defaults can only add to the global ones), so functions created later were callable by the browser's roles. Fixed globally in this phase's migration |
| S17 secrets | gitleaks over the **full history**, all branches: 99 commits, no leaks |
| S19 dependencies | `npm audit --omit=dev` 0; `pip-audit` 0; all of `npm audit`: 6 moderate in one dev-only chain (minimatch via eslint, no fix available) — accepted as before |
| S20 logs | The matrix collects every log line over ~360 requests: no tokens, emails or passwords. A mutation that logged the bearer token was caught |
| Browser, CSP | Production build under its CSP in Chromium, every role's pages, a play-through, Turnstile, the delete dialog: 0 violations, 0 console errors |
| Browser, accessibility | axe (WCAG 2.2 AA + best practice, contrast on), 10 pages and dialogs × 2 themes: 20/20 clean, including the delete dialog and the password step |
| Overhead | The limiter costs ~0.5 µs per check (at most 3 per request); end-to-end the difference is lost in the ~4 ms of test-client noise — well under the 1 ms budget |

## 7. The files

| Area | Files |
|---|---|
| Database | `supabase/migrations/20261104120000_account_deletion.sql`, `supabase/seed.sql` (`retention` login), `supabase/config.toml` (Mailpit SMTP port) |
| Domain | `app/domain/retention.py` |
| API | `app/api/ratelimit.py`, `app/api/security.py`, `app/api/deps.py` (limits, `recent_password`, activity), `app/api/errors.py` (429, safer 500 log), `app/api/routes/me.py` (`DELETE /me`), `app/auth/tokens.py` (`amr`), `app/main.py`, `app/config.py` |
| Job | `app/jobs/retention.py`, `mailer.py`, `emails.py`, `app/db/retention.py` |
| Client | `client/src/auth/DeleteAccount.jsx`, `AuthProvider.jsx` (why a session ended), `client/security-headers.js`, `vite.config.js`, `eslint.config.js` |
| Docs | this file, `threat-model.md`, `security-checklist.md` |

## 8. Tests

| Suite | Count |
|---|---|
| Server unit (`server/tests`) | 291 (domain rules still 100% covered) |
| Database (`server/tests_db`) | 705, including the matrix and lockdown |
| Client (Vitest) | 229 |

Mutation spot-checks were run on every step (each deliberate break was
caught; one equivalent mutant noted: the once-a-day activity check is
guarded in both Python and SQL).

## 9. Decisions and what's left

**Decisions** (full log in HANDOFF; reviewed by a skeptic, a
constraints reviewer and a user advocate before building):

| # | Decision | Instead of |
|---|---|---|
| D1 | Hard delete; authored cases stay as "Deleted user" | Anonymising, or a grace period |
| D2 | 730 days idle → delete, warned 30 days before; orphan sign-ups after 30 days without warning | Policy only, or keeping until deleted |
| D3 | Same origin in production; no CORS | A separate API domain with an allow-list |
| D4 | One API process, in-memory limits | Shared counters (Postgres/Redis) |
| D5 | Daniyaal's review is a hard gate | Self-review |
| D6 | Definer functions + a Python job | Service-role key in the API (breaks S18); Edge Functions + pg_cron |
| D7 | Our own small limiter | `slowapi` (one dependency fewer) |
| D8 | Our own `last_active_at` | Supabase's last sign-in time (refreshes keep sessions alive without a sign-in) |
| D9 | Recent password from `amr`, 403 `REAUTH_REQUIRED` | The token's `iat` (changes on every refresh) |
| D10 | CSP hash computed from the built page | A stored hash that can go stale |

**Changed during the build:** retention periods are fixed inside the
SQL functions rather than passed in (tighter than the design); the
route guard reads the OpenAPI schema because FastAPI 0.162 no longer
lists included routes in `app.routes`; the Supabase rate-limit
messages already existed in the sign-in modal.

**Left for Phase 7** (hosting):

- Schedule the retention job daily and give it production SMTP
  settings; until then, retention is built but not running.
- Apply `dist/security-headers.json` and HSTS on the host; set
  `VITE_SUPABASE_URL` for the build; run uvicorn with the flags above.
- Check on hosted Supabase that every definer function works (delete
  from `auth.users`, delete/trim `auth.audit_log_entries`, the orphan
  purge) — they do locally, where `postgres` is also not a superuser.
- Apply the recommended Supabase Auth limits.
- Privacy policy: retention periods, backups (accepted risk 1).
