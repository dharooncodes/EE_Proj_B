# Compliance audit (UK GDPR, EU GDPR, US/FERPA)

Audit date: 2026-11-27. Read-only review of `main` at 04d33cf plus PR #41
docs. This is an engineering gap list, **not legal advice**: every
lawful-basis, retention and wording choice below **NEEDS LEGAL REVIEW**.

## Context

- **Public users** sign up themselves and play cases we write. We are
  the **controller**.
- **Universities** are tenants (`organizations.type = 'university'`).
  They write their own cases and enrol students with a join code. We are
  the **processor**, and the university is the controller.
- There is no user-generated content on the public side and no AI
  grading. Scoring is rules-based (`server/app/domain/scoring.py`).
  Leaderboards are optional.
- Cases are fictional or anonymised, for education only.

Key: ✅ done · ⚠️ partial · ❌ missing · — not applicable

## Summary

The security base is strong: Phase 6 added a threat model, an authz
matrix covering 364 route × persona cells, an RLS lockdown, rate limits,
a CSP and gitleaks. The big gaps are **privacy operations** and
**content safety**:

- There is no age gate, data export or tenant offboarding.
- There are no legal pages or sub-processor list.
- Universities can publish without attesting that a case has no patient
  data.
- Errors in cases can't be reported, and cases have no clinical
  reviewer metadata.

Payments don't exist yet.

## 1. Security

| Item | Status | Evidence / gap |
|---|---|---|
| Password hashing | ✅ | Supabase Auth (bcrypt); our code never sees passwords (`docs/DECISIONS.md`). Min length 8, no breached-password check (`supabase/config.toml:213-218`) |
| Secure sessions / JWT | ✅ | ES256 via JWKS, issuer/audience/expiry checked (`server/app/auth/tokens.py`); 1 h expiry + refresh rotation (`config.toml:194,200`); role/org read from DB, never the token (`api/deps.py`). Token sits in localStorage, so XSS defence relies on the CSP |
| Rate limiting on auth | ⚠️ | Supabase auth limits + Turnstile CAPTCHA (`config.toml:230-260`), API limits (`api/ratelimit.py`). **Production** Supabase limits are not applied yet (Phase 7b) |
| HTTPS | ❌ | Not deployed. Planned on Fly.io (Phase 7b, BUILD_PLAN §8). `upgrade-insecure-requests` is ready (`client/security-headers.js`) |
| Security headers (CSP/HSTS) | ⚠️ | Strict page CSP with hash, no `unsafe-*` (`client/security-headers.js`); API headers (`api/security.py`). **HSTS missing**: deferred to the host (Phase 7b) |
| CSRF | ✅ | Bearer token in `Authorization`, no auth cookies, same origin, CORS closed. Classic CSRF doesn't apply |
| Input validation | ✅ | pydantic models with explicit fields (`api/schemas.py`, `author_schemas.py`), 100 KB body cap, DB checks, avatar magic-byte sniff (`domain/avatars.py`) |
| Parameterised queries | ✅ | psycopg 3 with `%(name)s` params, all SQL in `server/app/db/` (S14). No string-built user input |
| No secrets in repo | ✅ | `.gitignore` covers `.env*`; gitleaks over full history in CI (`.github/workflows/ci.yml`) |
| Audit logging: admin | ⚠️ | Role and org changes are logged (`role_changes`, `db/members.py:138`). **Not logged:** org provisioning, join-code rotation (only `join_code_rotated_at`, `db/members.py:281`), retention-job deletions |
| Audit logging: case edits | ⚠️ | Status changes and review notes are logged (`case_status_changes`, `db/authoring.py:367`). **Content saves aren't logged:** only `version` and `updated_at` change, with no record of who edited what |
| MFA for staff | ❌ | `[auth.mfa]` off. Admins can see every user, so TOTP for `admin`/`org_admin` is advisable (not in your list, recommended) |

## 2. Multi-tenancy

| Item | Status | Evidence / gap |
|---|---|---|
| Queries scoped by tenant | ✅ | `VISIBLE_CASE` (`db/cases.py:13`), `scope_org` (`services/authoring.py:46`), `_lock_member(..., organization_id)` (`services/members.py:218`). Tests: `tests_db/test_authz_matrix.py`, `test_author_api.py::test_other_org_cannot_see_or_edit`, `test_rls_lockdown.py` |
| Roles | ✅ | Enum `admin`/`org_admin`/`author`/`player` (`migrations/...core_schema.sql:8`, `...game_rules.sql:9`). Platform admin = `admin` in the internal org, university admin = `org_admin`, case author = `author`, student = `player` with a university org, public user = `player` with no org. There's no separate "clinical reviewer" role |
| Public vs university content | ⚠️ | University cases default to `visibility = 'org'`. Only an internal admin can publish `public` (`domain/case_status.py:35`). **But** the author sets visibility in the editor (`author/EditorSections.jsx:220`). The university admin never explicitly agrees to share, and no licence/consent is recorded. University students also see the whole public library (`VISIBLE_CASE`), which is intended (decision 2) |
| One account crosses tenants | ⚠️ | A single `users` row moves public → university → public (`POST/DELETE /me/org`). Controllership changes with it, and leaving keeps all history. Not wrong, but it must be defined for offboarding and the DPA |

## 3. Privacy (UK GDPR / EU GDPR / FERPA)

| Item | Status | Evidence / gap |
|---|---|---|
| Personal data inventory | ⚠️ | S21 gives a one-line summary (BUILD_PLAN §7F). Full inventory in [`docs/privacy/data-inventory.md`](docs/privacy/data-inventory.md). No ROPA or DPIA yet |
| User data export | ❌ | No endpoint. Article 15/20 requests would need manual SQL |
| Account deletion | ✅ | `DELETE /me` with re-auth (`routes/me.py`, `app_private.delete_account`); hard delete, cases kept as "Deleted user". Tests: `test_account_api.py`, `test_account_deletion.py` |
| Tenant export / deletion at contract end | ❌ | No org export or delete. `organizations` FKs are `on delete restrict` (core schema, `role_changes`) |
| Configurable retention | ❌ | Fixed **on purpose** in SQL (730/30/30/90 days, `...account_deletion.sql`, Phase 6 decision) and mirrored in `domain/retention.py`. Not per tenant, and the retention job isn't scheduled yet |
| Leaderboard toggle + nicknames | ❌ | There's no leaderboard API (empty page, `pages/Leaderboard.jsx`). `users.display_name` exists, but nothing separates a nickname from a real name. Nothing is exposed today |
| Cookie consent | ⚠️ | **No non-essential cookies or trackers today.** localStorage holds the auth session, theme and UI settings (`theme/theme.js`, `theme/uiSettings.js`). All are strictly necessary or requested by the user, so they're PECR-exempt. Turnstile sets security cookies (exempt). Missing: a cookie/storage notice, and a consent gate so any future error tracker or analytics can't load before consent |
| Age gate | ❌ | Nothing at sign-up (`auth/AuthModal.jsx`). No minimum age and no under-13 block (COPPA, UK/EU Article 8) |
| Sub-processor list | ❌ | Not documented. Draft in [`docs/privacy/sub-processors.md`](docs/privacy/sub-processors.md) |
| Privacy policy / terms / DPA | ❌ | The sign-up checkbox says "accept the disclaimer and terms of use" (`components/TermsCheckbox.jsx`), but there's no terms, privacy or DPA page. `accepted_terms_at` doesn't record *which* version was accepted |
| Breach response | ❌ | No incident or 72-hour notification procedure (UK/EU GDPR Article 33; processor duty to tell the university without undue delay) |
| FERPA (US universities) | ⚠️ | Student scores and attempts are education records. Tenant scoping and no third-party disclosure are ✅. Missing: DPA "school official" wording, deletion on instruction (= tenant deletion) |

## 4. Content safety

| Item | Status | Evidence / gap |
|---|---|---|
| Disclaimer at sign-up | ✅ | `content/disclaimer.js`, shown in `AuthModal.jsx:199` and the first-login screen (`RequireAuth.jsx:23`); acceptance stored as `users.accepted_terms_at` |
| Disclaimer on cases | ⚠️ | Only a footer link on every page (`layout/AppShell.jsx:200`). Not shown on the case brief or play screen as S22 intends. Clinical/legal sign-off is still TODO (`disclaimer.js:5`) |
| "No identifiable patient info" confirmation on publish | ❌ | `POST /author/cases/{id}/status` takes no attestation (`domain/case_status.py`). This is the main route for **special-category health data** to enter the system |
| Report-an-error + review queue | ❌ | Nothing exists |
| Case metadata | ⚠️ | Author ✅ (`cases.created_by`). Approval date and approver can be read from `case_status_changes`, but the approver isn't a clinical reviewer. No clinical reviewer field, no last-reviewed date, and nothing shown to players |

## 5. Accessibility (WCAG 2.2 AA)

| Item | Status | Evidence / gap |
|---|---|---|
| Automated checks: student side | ✅ | axe passes 20/20 pages in both themes with contrast checks (Phase 6 step 9). jsdom axe in unit tests (skips contrast) |
| Automated checks: case editor | ✅ | Editor, preview, review queue, portal and admin are covered by the Phase 5 axe run (16/16) |
| Manual audit | ❌ | Planned in Phase 7b, not done: keyboard-only, NVDA/VoiceOver, 200% zoom and 320 px reflow, reduced motion. WCAG 2.2 additions that need a human check: 2.4.11 Focus Not Obscured (sticky editor bar, sticky "Give your verdict"), 2.5.8 Target Size, 3.3.8 Accessible Authentication (Turnstile; paste allowed in password fields), 3.3.7 Redundant Entry |
| Accessibility statement | ❌ | Needed for UK public-sector partners (PSBAR 2018) |

## 6. Payments

| Item | Status | Evidence / gap |
|---|---|---|
| Stripe-only card handling | — | No payments code |
| Pricing / cancellation / renewal reminders | — | Not applicable yet. When added: Stripe Checkout + Customer Portal (no card data touches us), price shown before commitment, one-click cancel (UK DMCC Act subscription rules, US FTC "click to cancel" / state auto-renewal laws), reminder email before each renewal |

## Prioritised fix list

Effort: **S** ≤ ½ day · **M** 1–2 days · **L** 3–5 days. Each item is
one or more small commits with tests.

### Critical: before any real user or partner pilot

| # | Fix | Effort |
|---|---|---|
| C1 | Placeholder **Privacy notice** (public: controller), **Terms of use**, **University DPA template** (processor terms, Article 28 list, FERPA school-official clause) and **Cookie & storage notice** pages, each banner-marked "NEEDS LEGAL REVIEW". Link them from sign-up, the footer and the terms checkbox. Record the accepted terms version (`users.terms_version`) | M |
| C2 | **Age gate** at sign-up: required "I am 16 or over" checkbox (decision 4); store `age_confirmed_at` + the minimum used, no date of birth. Minimum is a server setting (default 16, hard floor 13). Enforced server-side on `POST /me` too | S |
| C3 | **Publish attestation**: the approver must tick "contains no identifiable patient information" when moving a case to `published` (and when submitting for review). Stored on `case_status_changes` (`attested_no_phi`). API refuses without it | S |
| C4 | **Data inventory + sub-processor list** committed as docs (Appendices A/B made authoritative, `docs/privacy/`), feeding C1 | S |

### High

| # | Fix | Effort |
|---|---|---|
| H1 | **User data export**: `GET /me/export` returns JSON with the profile, avatar (base64), sessions, moves, notes, questions, submissions, own role changes and IDs of authored cases. "Download my data" button on Profile. Rate limited. Tests | M |
| H2 | **Tenant export + full deletion**: internal-admin `GET /admin/orgs/{id}/export` (cases, members, progress) and `DELETE /admin/orgs/{id}` via a `SECURITY DEFINER` function: delete the org's cases and every session on them, then delete its members (decision 1), then the org itself. Typed confirmation and audit row. Isolation tests prove other tenants are untouched | L |
| H3 | **Audit log** table `audit_events` (actor, action, target, org, at, small JSON diff summary): case content saves (changed sections, not full text), org provisioning, join-code rotation, admin role changes, retention deletions (counts only). Append-only grants, retention-trimmed | M |
| H4 | **Explicit university consent to share publicly**: `public` visibility needs `org_admin` approval (recorded) before the internal admin can publish. Content-licence clause in the DPA/terms | S |
| H5 | **Report an error**: "Report a problem with this case" on the brief and result screens (category + ≤1000-char text, no free-text patient details prompt). Queue for the case-owning org's admins (internal admins for public cases) with open/resolved states | M |
| H6 | **Case metadata**: `clinical_reviewer` (name + credentials text), `last_reviewed_at`, required to publish. Shown to players in the case brief ("Written by … · Clinically reviewed by … on …"). Overdue-review flag after N months | M |
| H7 | **Configurable retention**: move the fixed periods into a `retention_policy` table (platform default + optional per-tenant override, within legal floor/ceiling). Keep DB functions as the enforcement point. Schedule the job (Phase 7b) | M |
| H8 | **HTTPS + HSTS + production Supabase auth limits/CAPTCHA**. Already Phase 7b. Track here as a launch blocker | (7b) |

### Medium

| # | Fix | Effort |
|---|---|---|
| M1 | **Leaderboards**, built with the API: per-tenant toggle (default off), public board opt-in, each user picks a nickname (never email or real name) and can hide themselves | L |
| M2 | Disclaimer strip on the case brief and play screen (S22) | S |
| M3 | **WCAG 2.2 AA manual audit** of the student side and case editor (keyboard, NVDA, zoom/reflow, 2.4.11, 2.5.8, 3.3.8) + fixes + accessibility statement page | L |
| M4 | **MFA (TOTP)** required for `admin`, recommended for `org_admin` | M |
| M5 | Breach-response runbook, DPIA draft and ROPA (docs, NEEDS LEGAL REVIEW) | M |
| M6 | Consent gate utility (`lib/consent.js`) that any future non-essential script must go through, plus a banner **only if** a non-essential tool is added | S |
| M7 | Breached-password protection (Supabase Pro HIBP) and an updated password policy in prod | S |

### Low

| # | Fix | Effort |
|---|---|---|
| L1 | Re-accept flow when the terms version changes | S |
| L2 | LICENSE, SECURITY.md, branch protection (already Phase 7b) | S |
| L3 | Payments: when introduced, Stripe Checkout + Portal, renewal reminders, cancel flow | — |
| L4 | Document localStorage token trade-off in the threat model (CSP is the mitigation) | S |

## Decisions (answered 2026-11-28)

1. **Offboarding:** student accounts are **deleted** with the tenant
   at contract end (after the university's export). Feeds H2.
2. **Library:** university students **see the public library**. A
   university case goes public only with **org admin + internal admin**
   approval. Feeds H4.
3. **Retention:** **per tenant** (the university is controller), with
   **2 years idle** kept as the public default. Feeds H7.
4. **Age gate:** minimum **16**, self-declared **checkbox** ("I am 16
   or over"); no date of birth stored. Feeds C2.
5. **Cookies:** **notice only**; a consent banner is added only if a
   non-essential tool arrives. Feeds C1, M6.
6. **Clinical reviewer:** **free-text** name + credentials + review
   date on the case, no new role. Feeds H6.
7. **ARIA:** stays **rules-based, no LLM**. No AI sub-processor.
   Revisit if that changes.
8. **Residency:** **London (UK) for all tenants**, stated in the DPA
   and sub-processor list.

Answered 2026-11-28 while building H2:

9. **Tenant deletion scope:** **all members** (players, authors, org
   admins) are deleted with the university, not just students.
10. **Audit row:** H2 **starts H3's `audit_events`** table (append-only,
    counts-only summary); H3 adds the other actions.
11. **Tenant export progress:** **every attempt by current members**,
    on the university's cases and the public library. Non-members who
    played its public cases appear only as counts.
12. **Delete safeguards:** the **exact name typed** plus a **password
    entered in the last 10 minutes**. The internal org can never be
    deleted.

## Appendix A: Personal data inventory

Moved to [`docs/privacy/data-inventory.md`](docs/privacy/data-inventory.md)
(C4), which is now the authoritative copy.

## Appendix B: Sub-processors (draft)

Moved to [`docs/privacy/sub-processors.md`](docs/privacy/sub-processors.md)
(C4), which is now the authoritative copy.
