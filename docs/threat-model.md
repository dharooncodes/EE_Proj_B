# Threat Model — Diagnosis Unknown

**Written:** 2026-11-04, Phase 6 · **Reviewer:** Daniyaal (sign-off
via the Phase 6 PR) · **Plan reference:**
[BUILD_PLAN.md](../BUILD_PLAN.md) §7 (S1–S22)

This page answers "what could go wrong, and what stops it?" for the
whole app. Every row names the security item (S-number) that covers
it and **the test that proves it**, so nothing here is a promise
without evidence. Terms in **bold** are explained in the glossary at
the end.

---

## 1. The pieces and where trust changes

```
 Browser (React app)                    ── untrusted: anyone can edit
   │  HTTPS, same origin (/ and /api)        requests or run scripts
   ▼
 Host / proxy  (Phase 7)                ── adds HTTPS, HSTS, real IP
   │
   ├──► API (FastAPI, one process)      ── trusts only a verified token
   │      │ connects as api_server        and our own users table
   │      ▼ (role app_api)
   │    Postgres (Supabase)             ── RLS on every table; the
   │      ▲ connects as `retention`       browser's roles get nothing
   │      │ (role retention_job)
   │    Retention job (daily, Phase 7)  ── sends warning emails (SMTP)
   │
   ├──► Supabase Auth (passwords, tokens, email confirmation)
   └──► Cloudflare Turnstile (CAPTCHA on sign-up, sign-in, re-auth)
```

Each arrow is a **trust boundary**: data crossing it is checked on the
receiving side.

## 2. What we protect

| Asset | Why it matters |
|---|---|
| Accounts and sign-ins | Someone else acting as you, or as an admin |
| Personal data: email, display name, notes, scores | Privacy (GDPR) |
| Case content, especially unpublished drafts | Universities' own work; answers |
| Game integrity: moves, scores, the correct answer | Fair results for trainees |
| Roles and org membership | Who can author, review, publish |

## 3. Threats by boundary (STRIDE)

**STRIDE** is a checklist of six kinds of threat: **S**poofing (pretending
to be someone), **T**ampering (changing data you shouldn't), **R**epudiation
(denying you did something), **I**nformation disclosure (seeing what you
shouldn't), **D**enial of service (stopping others using it),
**E**levation of privilege (getting rights you don't have).

### Browser → API

| | Threat | What stops it | Proved by |
|---|---|---|---|
| S | Calling the API as another user | Token signature, expiry, issuer, audience checked on every request (S2) | `tests/test_auth.py` |
| S | Using a token after the account is deleted | Any request → 401 `ACCOUNT_DELETED` (the API asks the database whether the sign-in account still exists), so every device signs out; the profile can't be recreated (S21) | `test_account_api.py::test_leftover_token_after_deletion` |
| S | A stolen or guessed password, above all an admin's or university admin's | Two-step sign-in (M4): admins and university admins must enrol an authenticator app, and any enrolled account needs an `aal2` session, checked by the API from the verified token. Code attempts are limited by Supabase Auth only | `test_mfa.py` |
| S | The password of an account about to become an admin or university admin | Promotion, including naming the first admin of a new university, is refused until the account has a verified authenticator (`MFA_SETUP_FIRST`). A removal made at the same moment waits for the promotion and is then refused | `test_mfa_reset.py::test_promotion_needs_two_step`, `::test_new_org_admin_needs_two_step`, `test_mfa_last_factor.py::test_removal_waits_for_a_promotion` |
| S | The password of an admin or university admin with no authenticator (never set up, or just reset) | **Open:** setup trusts the password alone, so whoever has it can enrol their own app. A database trigger stops Supabase Auth removing their last one (a hosted project must be checked for it). Someone already past the code can still add their own and then remove the original. Every admin and university admin must enrol before launch, and again straight after a reset | `test_mfa_last_factor.py` (removal only) |
| E | Abusing the two-step reset to take over an account | Internal admins only, password typed in the last 10 min, never your own, one `mfa.reset` audit row, ends the target's sessions. Tokens already issued last up to 1 hour; an admin's or university admin's stops working on every API route at once, because such an account with no authenticator is refused even at `aal2`. The admin checks identity out of band | `test_mfa_reset.py` |
| S | A stolen or idle session deleting an account | `DELETE /me` needs the password typed in the last 10 min (amr), plus CAPTCHA to re-enter it | `test_account_api.py::test_delete_me_needs_a_recent_password` |
| E | An unattended or stolen admin session creating another admin, or taking a university's data | Making an admin or university admin (from the user list or with a new university) and exporting a university need the password typed in the last 10 min | `test_members_api.py::test_promotion_needs_a_recent_password`, `::test_create_org_with_an_admin_needs_a_recent_password`, `test_tenant_api.py::test_export_needs_a_recent_password` |
| T | Editing moves or score in the request | Server computes both; client values ignored (S10) | `tests/domain/*`, `test_api.py` |
| T | Submitting twice to keep the best score | One submission per session in the database (S11) | `test_schema.py`, `test_api.py` |
| T | Malformed or huge bodies | Schema validation → 400; 100 kB cap → 413 (S13) | `tests/test_errors.py` |
| T | SQL injection through form text | Parameterised queries only (S14) | code review; `test_members_api.py` (LIKE escaping) |
| I | Reading another player's attempts or notes | Every session/note query filtered by the caller (S6) | **authorization matrix** (`other's …` rows) |
| I | Seeing another university's org-only cases, or learning they exist | 404 for anyone outside the org (S7) | matrix (`org-only case`, `start org-only case`) |
| I | Re-reading a case's clinical content after it is unpublished or the player leaves the org | `GET /sessions/{id}` is 404 once the case is hidden; history lists the attempt unlinked (M13) | `test_api.py::test_unpublished_case_hides_played_sessions`, `test_play_stops_when_case_hidden` |
| I | Reading the correct answer in the network tab | API never sends it to players (S8) | `test_api.py` |
| I | Another university editing or reading drafts | Author routes scoped to the caller's org; 404 outside (S5) | matrix (`author …` rows) |
| I | Errors revealing internals | Generic messages; 500 logs type + stack only (S20) | `tests/test_errors.py`, matrix log check |
| D | Flooding the API | The token is verified once per request; anything without a valid one (no header, junk or forged) is limited per IP on every path except `/health`, valid ones per user, so junk from one machine can't lock out others behind the same IP; 429 + Retry-After (S16). Forged key ids refetch the JWKS at most every 30 s (10 s while fetches fail) with a 5 s timeout, and cached keys don't wait for the fetch. If the keys can't be loaded the reply is 503, not 401, so nobody is signed out; a revoked key is dropped within 5 minutes of the JWKS dropping it; a full limiter table logs a warning; 100 notes per session (M17) | `tests/test_security.py`, `tests/test_auth.py`, `tests/test_ratelimit.py` |
| D | Guessing join codes | 10 guesses an hour per user (S16) | `tests/test_security.py::test_route_limits_per_hour` |
| T | Calling Supabase Auth directly to sign up without accepting the terms or confirming age | A `before_user_created` hook refuses the account (H10); a hosted project must enable it in its dashboard | `test_signup_hook.py` |
| E | Setting a new password from a session left signed in | Supabase asks for the current password unless a reset link opened the session (`require_current_password`); sessions stop refreshing after 24 h, or 8 h without a refresh, and the last token works for up to an hour more (`[auth.sessions]`, Pro plan); the page also signs itself out after 30 minutes without input in any tab, or when reopened after that. This is client-side: it covers someone passing an unattended computer, not someone who edits browser storage. A hosted project must set all three in its dashboard | `test_mfa_last_factor.py::test_new_password_needs_the_current_one`, `authPages.test.jsx`, `idleTimer.test.jsx`; server time limits checked by hand |
| E | Signing up as an author or admin | Sign-up always makes a player; roles only from our table (S3, S4) | `test_api.py`, matrix |
| E | A player using staff, org-admin or admin routes | Role checks → 403 (S4, S5) | matrix (every staff/org/admin row) |
| E | Two admins demoting each other to zero admins | Advisory lock + "at least one admin" rule | `test_account_api.py::test_stale_admin_cannot_demote_the_last_other_admin` |

### Browser ↔ page (XSS and framing)

| | Threat | What stops it | Proved by |
|---|---|---|---|
| T/E | A case or note containing a script runs for others | Text rendered as text; raw-HTML APIs banned by lint (S15) | ESLint `no-restricted-syntax` |
| T/E | An injected script running anyway | Page **CSP**: own scripts + the theme script's hash + Turnstile only; no `unsafe-inline`/`eval` (S16) | `client/security-headers.test.js`; browser run: 0 violations |
| T | The app shown inside another site's frame (clickjacking) | `frame-ancestors 'none'`, `X-Frame-Options: DENY` | same |
| I | Other sites calling the API from a user's browser | No CORS at all (same origin) | `tests/test_security.py::test_other_sites_get_no_cors_permission` |

### API / job → database

| | Threat | What stops it | Proved by |
|---|---|---|---|
| I/T | Using the public Supabase key to read or change data directly | **RLS** on every table; browser roles have no grants, no policies, no callable functions (S9) | `test_rls_lockdown.py` (every table, view and function, plus Supabase's REST API with a real player token) |
| E | A bug in the API reaching password hashes | API role can't read the `auth` schema (S18) | `test_schema.py`, `test_account_deletion.py` |
| E | The API deleting accounts | Only through `app_private.delete_account`, granted to the API role alone; the API passes the token's own user id | `test_account_deletion.py` (grants) |
| E | The retention job doing more than its job | Own role: reads a few user columns, marks warnings, calls three functions; nothing else | `test_account_deletion.py::test_job_is_denied_everything_else` |
| T | Deleting a user who just came back | Retention delete re-checks inactivity under a row lock | `test_account_deletion.py::test_delete_inactive_waits_for_a_concurrent_touch` |

### Data at rest and in logs

| | Threat | What stops it | Proved by |
|---|---|---|---|
| I | Keeping personal data forever | Self-service delete; accounts idle 2 years (a university may set 1 to 6) deleted after a 30-day warning; abandoned sign-ups after 30 days; auth audit rows after 90 days (S21) | `test_retention_job.py`, `test_account_deletion.py`, `test_retention_policy.py` |
| I | Deleted users' email/IP left in Supabase's audit log | Purged with the account | `test_account_deletion.py::test_delete_account_removes_personal_data` |
| I | Tokens, emails or passwords in logs | Access log drops query strings and IPs; 500s log type + stack; job logs counts only; refusals (401/403/429) log status, code, method, path and user id under a request ID, never IP, email or token (S20, H19) | matrix log check, `test_security.py`, `test_logs.py`, `test_retention_job.py::test_logs_hold_counts_but_no_personal_data` |
| I | Secrets committed to git | `.env` ignored; gitleaks on every PR and over the full history (S17) | CI `secrets` job; full-history scan 2026-11-04: 99 commits, no leaks |
| R | "I never approved that case" / "I never promoted them" | Status changes and role changes are recorded with who and when (S4, S12) | `test_author_api.py`, `test_members_api.py` |

## 4. Accepted risks

These are known and accepted for a small pilot. Each has a reason and
a point at which it should be revisited.

1. **Backups keep deleted data for a while.** A deleted account stays
   in the database provider's backups until they expire (a few days to
   a few weeks, depending on the plan). The privacy policy (Phase 7)
   must say so.
2. **The API's database role can delete any account.** It does so only
   through `delete_account`, with the id from the caller's verified
   token. Someone who took over the API server could misuse it, but
   they could already change or read everything the API can.
3. **The API's role could back-date activity.** Same reasoning: only a
   compromised API could, and it could do worse directly.
4. **Abandoned sign-ups are deleted without a warning email.** These
   accounts never finished signing up (no profile) and may never have
   confirmed an email address.
5. **Rate limits reset when the API restarts**, and only work for one
   API process. Fine at pilot scale; revisit before running more than
   one instance (they would need shared counters).
6. **Warning emails go to the stored address**, which may be out of
   date for someone who hasn't signed in for their idle period.
7. **No outside penetration test** before a limited pilot. Revisit
   before a wide launch.
8. **We rely on Supabase and Cloudflare** for sign-in, tokens and the
   CAPTCHA. Their security is outside our control.

## 5. Glossary

| Term | Meaning |
|---|---|
| Trust boundary | A line where data passes from something we don't control to something we do; checks happen there |
| STRIDE | The six kinds of threat listed in section 3 |
| JWT / token | The signed "ID card" Supabase gives a signed-in user |
| amr | A part of the token saying how and when the user signed in (e.g. "password, 2 minutes ago") |
| RLS (Row-Level Security) | Postgres rules deciding which rows each database role may touch; with no rule, nothing |
| Definer function | A database function that runs with its owner's rights, so a limited role can do exactly one powerful thing through it |
| CSP (Content Security Policy) | A header telling the browser which scripts, frames and connections the page may use |
| CORS | Browser rules about which other websites may call our API |
| Rate limit | A cap on requests per user or IP in a time window (429 when over) |
| Authorization matrix | The test calling every route as every kind of user and checking each answer |
