# Phase 3 — Player API: What Was Done

**Branch:** `feat/python-server` (first built in Node on
`feat/phase-3-player-api`, then rebuilt in Python the same day —
BUILD_PLAN §9) · **Date:** 2026-10-20
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §6, §7 (S2–S4,
S6–S8, S10, S11, S13, S14, S20), §8 Phase 3

This note explains the API a player's browser will talk to: how a
request proves who it is, which cases a player can see, and how
playing a case — moves, hints, ARIA, submitting, retrying, revealing —
is checked and saved. The Phase 2 rules now run behind real HTTP
endpoints, backed by the database.

---

## TL;DR

- Every request needs a **Supabase login token**. The API checks its
  signature against Supabase's published keys, plus expiry, issuer
  and audience (S2). Role and org come from **our** `users` table,
  never from the token (S3).
- A player sees only **published** cases that are **public** or
  belong to **their own org**. Anything else is a 404, exactly like a
  case that doesn't exist (S7). The answer and locked results are
  never sent early (S8).
- A player can only touch **their own** sessions — anyone else's
  gives the same 404 (S6).
- Spending a move or submitting **locks the session row** for the
  length of the transaction, so simultaneous requests can't spend the
  same moves twice or submit twice (S10, S11). There's a test that
  fails if the lock is removed.
- Written in **Python**: FastAPI for the web layer, pydantic for
  input and output shapes, psycopg 3 for SQL, PyJWT for tokens.
  Interactive API docs are generated at **`/docs`**.
- **115 unit tests** (100% branch coverage of the game rules still
  enforced) and **78 database tests**, including **34 end-to-end API
  tests** against the local Supabase stack.

---

## 1. Trying it

```bash
npx supabase start                 # Docker Desktop running
uv sync --directory server         # Python + packages, first time
cp server/.env.example server/.env # local values work as-is
npm run dev:server                 # API on http://localhost:3000
npm run test:db                    # 78 database + API tests
```

To call it by hand, log in through Supabase Auth to get a token:

```bash
ANON=$(npx supabase status -o env | grep ^ANON_KEY= | cut -d'"' -f2)
curl -s -X POST \
  "http://127.0.0.1:54321/auth/v1/token?grant_type=password" \
  -H "apikey: $ANON" -H "Content-Type: application/json" \
  -d '{"email":"student@example.com","password":"diagnosis-local"}'
# then: curl localhost:3000/cases -H "Authorization: Bearer <token>"
```

Or open http://localhost:3000/docs, click **Authorize**, paste the
token, and try each endpoint from the browser.

---

## 2. Endpoints

All of them except `/health` need `Authorization: Bearer <token>`.
All except `POST /me` also need a profile (see §3).

| Method & path | Does |
|---|---|
| `POST /me` | Create the caller's profile — always `player`, no org. Body `{ "acceptedTerms": true }`. 201 new, 200 if it already existed |
| `GET /me` | Caller's id, role, org and terms acceptance |
| `GET /me/stats` | Total score, current streak, cases completed |
| `GET /disciplines` | The discipline grid in order: id, slug, name and `caseCount` — only cases the caller may see are counted |
| `GET /cases` | Case library the caller may play, each with its `discipline { slug, name }`. `?discipline=<slug>` narrows it; an unknown slug gives `[]`, not 404 |
| `GET /cases/{id}` | Briefing: patient, history, vitals, story, symptoms known from the start, and the action menu (labels and costs only) |
| `GET /hypothesis-categories` | The answer options |
| `POST /sessions` | `{ caseId }` — resume the open attempt (200) or start the next one (201) |
| `GET /sessions` | The caller's own attempts, newest first: id, case id and title, attempt, status, moves and points left, outcome (`isCorrect`, `score`, `revealedAt`), times, and `canRetry` / `canReveal` (only ever true on a case's latest attempt) |
| `GET /sessions/{id}` | Progress, unlocked results and symptoms, questions, notes, submission, `canRetry` / `canReveal` |
| `POST /sessions/{id}/actions` | `{ actionId }` — spend an investigation or a free hint (201) |
| `POST /sessions/{id}/questions` | `{ body }` — ask ARIA (2 moves, −15%); answered by a stub for now |
| `POST /sessions/{id}/notes` | `{ body }` — private note, allowed after the attempt ends but not once the case is hidden |
| `PUT /sessions/{id}/notes/{noteId}` | `{ body }` — rewrite a note; sets `updatedAt` (null until first edit) |
| `DELETE /sessions/{id}/notes/{noteId}` | Delete a note (204) |
| `POST /sessions/{id}/submission` | `{ hypothesisCategoryId, confidence }` — the one diagnosis for this attempt |
| `POST /sessions/{id}/reveal` | Give up and see the answer; finishes the case |

A retry is just `POST /sessions` again after a wrong answer: the API
works out the attempt number, pool and moves.

Errors always look like `{ "error": { "code", "message" } }`:

| Status | When |
|---|---|
| 400 | Body fails validation (`INVALID_INPUT`), bad JSON |
| 401 | Missing, expired, forged or wrong-audience token; sends `WWW-Authenticate: Bearer` |
| 403 | No profile yet (`PROFILE_REQUIRED`) |
| 404 | Missing **or not yours / not visible** — deliberately the same |
| 409 | A game rule said no: `NOT_ENOUGH_MOVES`, `ALREADY_TAKEN`, `NO_HINTS_LEFT`, `SESSION_LOCKED`, `CASE_SOLVED`, `NO_ATTEMPTS_LEFT`, `ATTEMPT_IN_PROGRESS`, `SOLUTION_REVEALED`, `NOT_LATEST_ATTEMPT` |
| 405 | Wrong method for a known path; `Allow` lists the right ones |
| 413 | Body over 100 kB |
| 500 | Anything unexpected — generic message, details only in the server log |

---

## 3. Logging in (S2, S3, S4)

```
browser ──login──▶ Supabase Auth ──token (ES256)──▶ browser
browser ──Bearer token──▶ API
                           ├──checks signature with Supabase JWKS
                           └──loads role + org from users table
```

- **Signature:** checked against the public keys Supabase publishes at
  `/auth/v1/.well-known/jwks.json` (fetched by PyJWT's `PyJWKClient`
  and cached for 5 minutes). Only `ES256` is accepted, so a token
  signed with a guessed shared secret or `alg: none` is refused.
- **Claims:** issuer must be our Supabase, audience `authenticated`,
  not expired, not an anonymous guest, and the subject must be a UUID.
- **Only the user id and email are used.** `user_metadata` is
  editable by the user, so a token saying `"role": "admin"` changes
  nothing — there's a test for exactly that. The `email` claim is the
  login's own address (Supabase changes it only after the user
  confirms), stored on the profile for member lists (Phase 5).
- **First login:** the browser calls `POST /me` once the player has
  accepted the terms. The API always creates a `player` with no org.
  Any `role` or `organizationId` in the body is thrown away. A
  repeat call only refreshes the stored email from the token; a token
  without an email gets 401.

## 4. Playing safely (S6–S8, S10, S11)

- **Own sessions only.** Every session query has
  `user_id = <caller>` in it. Asking for someone else's session gets
  the same 404 as asking for one that doesn't exist.
- **Visible cases only, all the way through.** The visibility rule is
  checked when an attempt starts **and** on every move, question,
  note (add, edit, delete), submission and reveal. If a case is unpublished to fix it, or a
  student leaves the university, play stops. Their own history stays
  readable.
- **Nothing early.** The briefing lists actions without results. A
  session shows only results the player has paid for and symptoms
  those actions unlocked. The correct answer appears only after a
  correct diagnosis or a reveal — never after a miss, because the
  player may still retry.
- **The server does the maths.** The browser sends *what* it wants
  (an action id, a category, a confidence). Moves, points, correctness
  and score are worked out by the Phase 2 functions. A `score` or
  `movesRemaining` in the body is ignored.
- **Row locking.** Every write runs in one transaction:

  ```
  begin
    select … from player_sessions where id = … and user_id = …
      for update                       ← other requests wait here
    domain rule (spend_move / ask_question / score_submission)
    insert into the log; update the session
  commit                               ← lock released
  ```

  Starting, retrying and revealing also lock the player's `users` row,
  always **before** the session row, so two requests can never wait on
  each other forever (deadlock).

  In code this is `with transaction(pool) as conn:` (in
  `app/db/pool.py`): psycopg commits when the block ends normally and
  rolls back if anything inside raises.

  FastAPI runs these plain `def` endpoints on a thread pool, so
  requests really do run at the same time — which is why the lock
  matters.

## 5. Input and errors (S13, S14, S20)

- Every body is checked with a **pydantic** model
  (`app/api/schemas.py`). Unknown keys are dropped, text is trimmed and
  length-limited, and ids must be UUIDs. A malformed id in the URL is
  a 404, not a database error. Bodies over 100 kB are refused before
  they are read in full.
- **Responses are pydantic models too.** Each one lists exactly the
  fields that may be sent, so a column added to a query later can't
  leak by accident (S8). They also turn `snake_case` into the
  `camelCase` the React client expects.
- Every query uses psycopg parameters (`%(name)s`) — no user text is
  ever pasted into SQL.
- Unexpected errors return a generic 500. The log line has the method,
  path and error only — no headers (so no token) and no body (so no
  notes).

## 6. The files

All under `server/app/`:

| File | Role |
|---|---|
| `config.py` | Reads `DATABASE_URL`, `SUPABASE_URL`; stops at startup if one is missing |
| `auth/tokens.py` | `TokenVerifier` — the token check (S2) |
| `api/deps.py` | FastAPI dependencies: caller's id (401), profile with role/org from our table (403), UUID path ids |
| `api/schemas.py` | pydantic request and response models |
| `api/errors.py` | `HttpError`, domain code → HTTP status, body size cap, safe 500s |
| `api/routes/*.py` | The routers: `me`, `cases`, `sessions` |
| `services/play.py` | Each game flow as one locked transaction calling the domain rules |
| `db/*.py` | Parameterised SQL: users, cases, sessions; the pool and `transaction()` |
| `main.py` | `create_app()` (tests inject a pool and verifier) and `build_app()` (what uvicorn runs) |
| `__main__.py` | `python -m app` — local dev server with reload |

Packages (in `server/pyproject.toml`, pinned in `uv.lock`):
**FastAPI** + **uvicorn**, **psycopg 3** + **psycopg-pool**,
**PyJWT[crypto]**; for development **pytest**, **pytest-cov**,
**ruff**, **httpx2** (FastAPI's test client) and **pip-audit**. All
are MIT/BSD/Apache-licensed except psycopg (LGPL-3.0 — fine for use
as an unmodified library). CI runs `pip-audit` alongside `npm audit`.

## 7. Tests

| Suite | Where | Needs |
|---|---|---|
| Game rules, token checks, error mapping, validation (114) | `server/tests/` | nothing — `npm test` |
| Schema (44) and API end to end (34) | `server/tests_db/` | `npx supabase start`, then `npm run test:db` |

The API tests sign tokens with their own throwaway ES256 key, so they
can make expired, forged or wrong-audience tokens. One test also logs
in to the real local Supabase and checks the API accepts that token
and refuses it with one character changed. The tests create their own
four accounts and delete them afterwards, so the seed data is never
touched.

They prove the Phase 3 "done when": a player can't read or write
another player's session, and can't see another org's org-only
cases. They also cover scoring, retries, a "certain" miss burning a
retry, reveal rules, and three races (eight ARIA questions at once,
three submissions at once, five starts at once). With the
`for update` removed, the race tests fail — checked by hand.

## 8. Decisions and what's left

- **Decided 2026-10-20:** an org admin **may** approve a case they
  submitted themselves (flagged in Phase 2; kept as is).
- **ARIA** still answers with a fixed stub message. Questions are
  charged and logged.
- **Rate limits, security headers and CORS** are Phase 6 (S16).
  Until then, the API shouldn't be exposed beyond local development.
- **Promoting users and joining an org** are Phase 5. For now the
  seed accounts are the only non-player or org accounts.
