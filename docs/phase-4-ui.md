# Phase 4 — Player UI: What Was Done

**Branch:** `feat/phase-4-player-ui` · **Date:** 2026-10-30
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §7 (S1, S4, S15,
S18, S22), §8 Phase 4

This note explains the React client a player now uses: signing up and
in, finding a case, playing it, and seeing how they did. It replaces
the static prototypes (`index.html`, `homepage.html`, `dashboard.html`,
`about_us.html`), which were deleted once rebuilt.

**Done when:** a player can finish the seeded case in the browser —
checked by signing in as `player@example.com`, playing "The Man Who
Couldn't Stop Coughing" (two investigations, the free hint, Save &
Exit and resume, a note) and diagnosing it for 1272 points.

---

## TL;DR

- **Pages:** landing + sign-in modal, discipline grid, case list,
  three-panel play view, history, About, plus email-link pages
  (`/auth/callback`, `/reset-password`).
- **Disciplines:** cases now belong to one of 40 clinical disciplines
  (a lookup table) instead of free-text `category`; the grid shows how
  many cases the player can see in each.
- **Auth:** Supabase Auth only — the browser has the auth client and
  the anon key, never a database client (S18). Sign-up needs a
  Turnstile CAPTCHA and the disclaimer ticked (S4, S22).
- **Game integrity:** every move, hint, submission and reveal shows the
  session the server sends back; the client never works out moves,
  points or scores itself (S10, S11).
- **Accessibility:** WCAG AA contrast in both themes (checked by a
  test and by axe in a real browser), keyboard tabs and dialogs.

## 1. Trying it

```bash
npx supabase start
cp client/.env.example client/.env   # paste ANON_KEY from supabase status
npm run dev                          # http://localhost:5173
```

Sign in as `player@example.com` / `diagnosis-local`, or register a new
account and open the verification email in Mailpit
(http://127.0.0.1:54324).

## 2. Pages

| Path | Page | Who |
|---|---|---|
| `/` | Landing; `?auth=login\|register\|forgot` opens the modal | anyone |
| `/about` | The team | anyone |
| `/auth/callback` | Where the verification email lands | anyone |
| `/reset-password` | Choose a new password | link holder |
| `/disciplines` | Discipline grid + score, streak, completed | player |
| `/disciplines/:slug` | That discipline's case cards | player |
| `/play/:sessionId` | The three-panel play view | player |
| `/history` | Every attempt with result and score | player |

Player pages sit behind `RequireAuth`: no session sends you to the
sign-in modal with `?next=` (only ever a local path, so it can't be
used to redirect elsewhere), and no profile yet creates one.

## 3. Signing up and in (S1, S4, S22)

- **CAPTCHA:** sign-up, sign-in and password reset each need a fresh
  Turnstile token. Locally, Cloudflare's public test keys (in
  `client/.env.example` and `supabase/config.toml`) always pass.
  Production sets its own site key and puts the secret only in the
  hosted Supabase dashboard.
- **Disclaimer:** ticking it at sign-up is stored with the account
  (`accepted_terms`), so the first login creates the profile
  (`POST /me`) without asking again. An account without it sees an
  accept screen first. The text lives in
  `client/src/content/disclaimer.js` and still needs clinical/legal
  sign-off. It is also one click away in every page's footer.
- **Email links** use PKCE: they carry a one-time code only the
  browser that asked for it can use — no tokens in URLs. Opened
  elsewhere, the page explains and asks the player to sign in.
- **Expiry:** a 401 from the API signs out locally and says the
  session expired. Signing out clears all cached data.

## 4. Playing (S10, S11, S15)

- **Start / resume / retry** are all `POST /sessions`; the server
  decides which. Save & Exit just leaves — everything is already
  saved.
- **Actions** costing 2 moves, submitting and revealing ask first.
  Unaffordable actions are disabled; a refused one shows the API's
  reason and reloads the session.
- **Notes** save optimistically and roll back (keeping the text) if
  the save fails.
- **ARIA** is visible but disabled until the real assistant exists,
  so nobody spends 2 moves on the placeholder reply.
- **Text** from cases and notes is rendered as plain React text —
  never as HTML (S15).

## 5. Server changes

- Migration `20261030120000_disciplines.sql`: `disciplines` lookup
  (40 rows, read-only for the API, RLS on), `cases.discipline_id`
  replacing `cases.category`.
- `GET /disciplines` (visible case counts) and
  `GET /cases?discipline=<slug>`.
- `GET /sessions` now includes the case title, outcome and
  `canRetry` / `canReveal` (same rules as the session view).
- The connection pool checks each connection as it hands it out, so a
  database restart no longer turns the next requests into 500s.

## 6. The files

```
client/src/
  lib/        api.js (token + ApiError), authClient.js, queryClient.js,
              queries.js, caseStatus.js
  auth/       AuthProvider, AuthModal, RequireAuth, profile.js
  play/       PatientStory, CaseWorkspace, Evidence, NotesPanel,
              DecisionPanel, ResultView, playApi.js
  pages/      Landing, Disciplines, CaseList, Play, History, About,
              AuthCallback, ResetPassword, NotFound, CrashPage
  components/ Modal, ConfirmDialog, Tabs, Turnstile, Chip, ...
  theme/      ThemeProvider + tokens (colours live in index.css)
```

## 7. Tests

- **Client:** 121 Vitest tests with Testing Library and MSW (a fake
  API) — auth gates, guard, every page, the play flow, notes rollback,
  axe checks, and a contrast test that reads the colour tokens from
  `index.css` and checks every pair in both themes.
- **Server:** 115 unit + 92 DB tests, including the disciplines
  schema/API and the pool replacing a killed connection.
- **Browser (not committed):** Playwright runs of the sign-up flow
  (through Mailpit), the done-when playthrough, and axe with colour
  contrast on every page in both themes — all clean.

## 8. Decisions and what's left

- Decided this phase: discipline grid before the case list;
  Turnstile; `@supabase/auth-js` instead of the full `supabase-js`;
  theme as CSS variables swapped by a `light` class.
- **Left:** disclaimer and seed cases need clinical/legal sign-off;
  the committed Playwright E2E test and a full error/loading pass are
  Phase 7; the client bundle is ~146 kB gzipped (Vite warns above
  500 kB unzipped) — code-splitting can wait for Phase 7; CORS,
  security headers (including a CSP hash for the theme script in
  `index.html`) and rate limits are Phase 6.
