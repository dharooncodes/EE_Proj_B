# Gotchas

## Open TODOs and gaps

- **No clinical or legal sign-off yet** for the disclaimer and seed
  cases. This blocks any external demo.
- **ARIA is a stub that still costs** 2 moves + 15% of the pool.
- **Leaderboard has no API.** The page is an empty state.
- **Not done yet:**
  - Phase 6 second review;
  - Phase 7b (hosting, monitoring, legal pages);
  - review emails;
  - the bundle is over 500 kB.
- **Stale text:**
  - BUILD_PLAN §6 says `middleware/`;
  - `security.sql` says "Express" (that migration is merged, so leave
    it);
  - HANDOFF says avatars go in Storage.

## Local setup (Windows)

- **Stopping `npm run dev` can leave `python -m app` alive on :3000,
  serving old code.** Find it with `netstat -ano | findstr :3000`,
  then `taskkill //F //T //PID <pid>`.
- **e2e reuses whatever server is already running on :3000.**
- **`supabase db reset` returns before the DB is healthy.** Wait
  before starting the API or tests.
- **Git Bash `docker exec` needs `MSYS_NO_PATHCONV=1`.**
- **Mailpit's SMTP port** needs one `supabase stop && start` after
  pulling Phase 6.
- **Run `npm install` at the root only.** You need both `.env` files,
  and Turnstile needs internet access.

## Tests

- **Manual browser use pollutes the seed** (new auth users, stats, the
  3 attempts per case). Run `npx supabase db reset` afterwards.
- **e2e needs a fresh reset and `npm run build`** (it runs against
  preview).
- **Plain `pytest` skips `tests_db/`.** Use `npm run test:db`.
- **Coverage applies to `domain/` only, at 100% branches.**
- **E2E selectors:** click the label, not the `sr-only` radio. Wait on
  stats with `toHaveText`.
- **jsdom axe skips contrast.**
- **CI e2e once flaked on port 54322.** Re-run before you debug.

## Server

- **Middleware runs in reverse order of adding.** Keep
  `SecurityHeaders` added last.
- **Every request verifies its JWT, and JWKS is fetched every 5
  minutes.** A slow Supabase slows the whole API.
- **The rate limiter is in memory:** extra workers multiply the
  limits, and a restart resets them.
- **`FORWARDED_ALLOW_IPS` must be the real proxy.** Otherwise IPs are
  shared or spoofable.
- **The 100 KB body limit applies to everything**, big case documents
  included.
- **Any 401 signs the client out.** Send 401 only for token problems.
- **`current_user` writes on GET** (it updates email and
  `last_active_at`).
- **A deleted account's token lives for up to 1 hour.** Keep the
  `ACCOUNT_DELETED` check.
- **The last internal admin can't delete their account** (`DU001`).
- **Sessions 404 if their case is unpublished or the player leaves
  the org.**
- **`extra="ignore"` drops misspelled request fields silently.** JSON
  is camelCase.

## Database

- **Never edit a merged migration.**
- **A new enum value can't be used in the transaction that adds it.**
- **`api_server` and `retention` exist only in `seed.sql`.** Create
  them by hand in staging and production.
- **Case saves park rows first** (`_park_rows`) because the unique
  constraints can't be deferred.
- **New stats queries must filter `is_practice`.**
- **The attempt unique index is split into two partial indexes on
  purpose.**

## Client

- **`index.html` must have exactly one inline `<script>`.** Otherwise
  the build throws.
- **The dev server has no CSP.** Test UI changes in `vite preview`.
- **A missing `VITE_SUPABASE_URL` only warns**, and no headers file is
  written.
- **localStorage keys:**
  - `"theme"` is duplicated in `index.html` and `theme.js`;
  - renaming `"diagnosis-unknown-auth"` signs everyone out.
- **`sr-only` inside `overflow-x` needs a `relative` parent.**

## Dependencies and CI

- **A new transitive CVE can turn `main` red with no code change.**
  Bump the lock and land it fast.
- **`mocks/` (the team's designs) is git-ignored.**
