# Decisions

Reasons come from `BUILD_PLAN.md` §9, the phase docs or code comments.
**(?)** means the reason is my guess.

## Architecture

- **The API owns all logic, and the browser never touches the DB.**
  The server decides moves and scores (S10), and RLS is only a backup.
- **FastAPI/Python instead of Express (2026-10-20).** It's the
  language the team knows best.
- **Layers: domain (pure) → services → api → db.** Rules are cheap to
  test, and all SQL is in one place.
- **Injectable `create_app`.** Tests pass their own pool, verifier and
  limiter.
- **One origin (`/api` behind the host's proxy).** So there's no
  CORS.

## Data

- **psycopg 3 + parameterised SQL, no ORM.** Every query can be
  reviewed, and locks and partial indexes are easy (S14).
- **SQL migrations, never edited after merge.** Every database
  rebuilds the same way.
- **The `api_server` login has least privilege, never `postgres` or
  service-role.** A compromised API can't read `auth.*` (S18).
- **RLS everywhere, with no grants for anon or authenticated.** The
  public key can't read anything (S9).
- **Append-only grants, one submission per session, and `for update`
  locks.** No rewriting moves, and no double-spending (S11).
- **`player_stats` is a view.** Totals can't drift, and it's fine at
  <100 users.
- **Practice runs are flagged rows, and a trigger forces 0 points.**
  They reuse the play engine, and the DB guarantees no score change.
- **The case `version` column (optimistic lock) and whole-document
  saves.** Concurrent edits get a 409, and each save is one
  transaction.
- **Avatars in Postgres, not Storage (2026-11-26).** Storage would
  need the service-role key, and the images are small.
- **Deletion goes through `SECURITY DEFINER` functions.** No
  service-role key, and the retention periods are fixed in SQL.
- **Hard delete; authored cases stay as "Deleted user".** Keep only
  what's needed (S21) without losing partner content.

## Auth and security

- **Supabase Auth, and only `auth-js` in the browser.** No passwords
  in our code, and no data client to misuse.
- **PKCE email links.** No tokens in URLs.
- **JWKS + ES256, checking issuer, audience and expiry.** No shared
  secret, and forged tokens are refused.
- **Role and org from the `users` table.** `user_metadata` can be
  edited by the user (S3).
- **Players only at sign-up, staff by invite.** Nobody can promote
  themselves (S4).
- **Org join codes (2026-11-02).** They work with any email and need
  no mailer.
- **404 for hidden or malformed ids.** It doesn't reveal what exists
  (S7).
- **Response models list every allowed field.** Extra columns can't
  leak (S8).
- **403 `REAUTH_REQUIRED`, not 401.** A 401 would sign the user out.
- **Our own header middleware, and a CSP hash computed at build
  time.** No `unsafe-inline`, and the hash can't go stale.
- **In-memory rate limits.** One process and <100 users; losing the
  counts on restart is an accepted risk.
- **Per-IP limits only for anonymous requests.** A shared campus IP
  isn't blocked.
- **Logs drop queries, IPs, bodies and exception messages.** S20.
- **Turnstile CAPTCHA.** It's free and Supabase supports it (?).

## Client

- **Plain JSX, no TypeScript.** The plan chose it, probably for a
  lower learning curve (?).
- **Tailwind v4 through Vite.** The CDN script doesn't fit a strict
  CSP.
- **Bootstrap breakpoint widths, without Bootstrap.** They match the
  team mockups.
- **TanStack Query, no mutation retries.** A retried move would cost
  points twice.
- **Clear the cache on sign-out.** Shared machines.
- **Lazy staff routes.** Players never download staff code.
- **@fontsource fonts.** `font-src 'self'` and no Google requests.
- **Theme per device; font and ECG on the account.** The theme must
  apply before React loads.
- **Avatars as `data:` URLs.** `<img>` can't send the token, and the
  CSP has no `blob:`.

## Tooling

- **npm workspaces + uv scripts.** One command set for both
  languages.
- **`uv sync --locked` in CI.** Reproducible installs.
- **100% branch coverage on `domain/` only.** The rules are where
  bugs cost points.
- **An authz matrix test.** Proves S5–S8 for every endpoint at once.
- **One e2e smoke test, no retries.** Flaky tests get fixed, not
  retried.
- **LF via `.gitattributes`.** Windows and Linux diffs agree.
