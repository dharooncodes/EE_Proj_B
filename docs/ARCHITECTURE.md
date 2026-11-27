# Architecture

```
React SPA (client/) ── auth only ──► Supabase Auth
   │ /api/* + Bearer JWT (same origin; Vite proxy locally, no CORS)
   ▼
FastAPI (server/app) ── psycopg 3 as api_server ──► Postgres (Supabase)
                                                    RLS on, anon has
Retention job (server/app/jobs) ── as retention ──► no grants
```

The browser never queries the DB, and the API never holds the
service-role key.

## Folders

```
client/src/   lib/ (api.js, queries, authClient)  auth/  layout/
              pages/  play/  author/  review/  org/  admin/
              components/  theme/  test/ (MSW, fixtures)
client/security-headers.js   CSP built from dist/index.html
server/app/   main.py (factory + middleware)  config.py
              auth/tokens.py (JWKS, ES256)
              api/ (routes/, schemas, deps, errors, security, ratelimit)
              services/ (one locked transaction per flow)
              domain/ (pure rules, 100% branch coverage)
              db/ (the only SQL)  jobs/ (retention + mail)
server/tests/        unit, no DB      server/tests_db/  needs Supabase
supabase/            migrations/, seed.sql (+ local DB logins)
e2e/                 one Playwright smoke test
```

## One request

Middleware runs in this order (the last one added runs first):

1. `SecurityHeaders`
2. `CatchUnexpected` (500)
3. `BodySizeLimit` (100 KB)
4. `AnonymousRateLimit`, which verifies the JWT once and limits
   requests without one per IP

Then the request reaches `deps.py`:

- `current_identity`: 401 without a valid token, plus per-user rate
  limits.
- `current_user`: role and org come from the `users` table, never the
  token.
- A role guard, if the route has one.

After that: route (pydantic in, response model out, camelCase JSON) →
service (`transaction` + `for update`) → `domain/` decides → `db/`
writes. Errors become `{"error": {code, message, problems?}}`.

## Key flows

- **Sign-up:** Supabase Auth (Turnstile, PKCE). Then `POST /me`
  creates a player with no org. Joining an org is `POST /me/org` with
  a join code.
- **Play** (`services/play.py`):
  - `POST /sessions` starts, resumes, retries or practises;
  - `/actions` spends a move;
  - `/questions` is the ARIA stub;
  - `/submission` scores;
  - `/reveal` gives up.

  Practice runs are `is_practice` rows worth 0 points. The answer is
  only sent once the case is finished.
- **Authoring** (`services/authoring.py`):
  - `PUT /author/cases/{id}` saves the whole document plus its
    `version` (409 if stale);
  - `/status` moves draft → in_review → published, with an audit row.
- **Members** (`services/members.py`): `/org/*` for org admins and
  `/admin/*` for internal admins. Role changes are logged.
- **Deletion/retention:** `DELETE /me` needs a password typed in the
  last 10 minutes. Both deletion and the daily job go through
  `SECURITY DEFINER` functions in `app_private`.
- **Avatars:** the browser shrinks to 256 px → `PUT /me/avatar` →
  magic-byte check → stored as `user_avatars.data` (bytea). The client
  shows it as a `data:` URL.

## Client

- `AuthProvider` gives `api()` the token. On a 401 it signs out, and
  it clears the query cache on sign-out.
- All server state goes through TanStack Query: no retries on 4xx,
  and mutations never retry.
- Staff routes are lazy-loaded behind `RequireRole`.
- The theme is per device (an inline script in `index.html`). Font
  and ECG settings live on the account, cached in localStorage.

## Where to change things

| What | Where |
|---|---|
| Points, costs, pools | `server/app/domain/rules.py` |
| Moves / scoring / retries | `domain/moves.py`, `scoring.py`, `attempts.py` |
| Case lifecycle, document rules | `domain/case_status.py`, `case_document.py` |
| Who sees which case | `db/cases.py` (`VISIBLE_CASE`) |
| Fields sent to the browser | `api/schemas.py`, `*_schemas.py` |
| Auth guards, rate limits | `api/deps.py`, `api/ratelimit.py` |
| Error code → HTTP status | `api/errors.py` (`DOMAIN_STATUS`) |
| Page CSP | `client/security-headers.js` |

## Database

```mermaid
erDiagram
    organizations ||--o{ users : members
    organizations ||--o{ cases : owns
    disciplines ||--o{ cases : "filed under"
    hypothesis_categories ||--o{ cases : "correct answer"
    users ||--o| user_avatars : picture
    cases ||--o{ investigation_actions : "moves buy"
    cases ||--o{ symptoms : has
    investigation_actions |o--o{ symptoms : unlocks
    cases ||--o{ case_status_changes : audit
    users ||--o{ role_changes : audit
    users ||--o{ player_sessions : plays
    cases ||--o{ player_sessions : "attempt at"
    player_sessions ||--o{ session_actions : "moves spent"
    player_sessions ||--o{ session_questions : ARIA
    player_sessions ||--o{ session_notes : notes
    player_sessions ||--o| submissions : "max 1"
```

The diagram leaves out the case content tables (`patient_history`,
`vital_signs`, `timeline_events`). `player_stats` is a view over
`submissions` that excludes practice runs. `session_actions`,
`submissions` and the audit tables are append-only (insert and select
grants only).

## Tests

- `npm test`: client tests plus server unit tests.
- `npm run test:db`: needs Supabase running.
- `npm run test:e2e`: needs a reset and a build first.

CI also runs format, lint, build, npm audit, pip-audit and gitleaks.
