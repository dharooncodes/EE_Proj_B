# Phase 5 — Authoring & Review: What Was Done

**Branch:** `feat/phase-5-authoring` · **Date:** 2026-11-02
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §7 (S4, S5, S12,
S13, S14, S15), §8 Phase 5

This note explains the staff side of Diagnosis Unknown: authors
writing cases, reviewers approving them, universities managing their
members, and the internal team running the platform. Players gain a
profile page and can join their university with a join code.

**Done when:** an author in org A cannot see or edit org B's cases,
and a new case can go draft → published. Checked by the integration
test `test_other_org_cannot_see_or_edit` (every authoring route is a
404 for Southbank's author on a Northfield case) and in the browser:
`author@example.com` wrote a full case in the editor and submitted it,
`orgadmin@example.com` previewed and approved it,
`student@example.com` found it under Internal Medicine, and
`southbank-author@example.com` got "Not found".

---

## TL;DR

- **Who does what:** authors write drafts in their own org; org admins
  review their org's cases and manage its members; internal admins do
  everything, including publishing to the public library (S5, S12).
- **Editor:** one page of sections, saved as a whole document with a
  version number. A second editor saving an older version is refused
  rather than overwriting (`EDIT_CONFLICT`).
- **Review:** draft → in review → published. Submitting or publishing
  needs a complete case (`CASE_NOT_READY` lists every gap); sending a
  case back needs a note; every move is logged.
- **Played cases:** once anyone has attempted a case, only text edits
  and new rows are allowed, so past scores and reveals stay true.
- **Membership:** players join with a university's join code;
  org admins move members between player and author; only internal
  admins grant anything higher. Every change is audited (S4).

## 1. Trying it

```bash
npx supabase db reset                # new migration + seed accounts
npm run dev                          # http://localhost:5173
```

All seed accounts use the password `diagnosis-local`:

| Account | Try |
|---|---|
| `author@example.com` | **Author** → New case; Submit for review |
| `orgadmin@example.com` | **Review** (approve / send back), **Org** (code, members) |
| `admin@example.com` | **Admin** (provision a university, place users) |
| `southbank-author@example.com` | Northfield's cases are "Not found" |
| `player@example.com` | **Profile** → join with `NRTH-FD26` |

## 2. Pages

| Path | Who | What |
|---|---|---|
| `/profile` | everyone | Display name; join or leave a university (players) |
| `/author` | author, org admin, admin | Case list by status; New case |
| `/author/cases/new`, `/:id` | same | The case editor |
| `/author/cases/:id/preview` | same | Players' view, all unlocked, answer shown; review buttons |
| `/review` | org admin, admin | Waiting for review, and published (unpublish) |
| `/org` | org admin | Join code (copy, rotate), members (role, remove) |
| `/admin` | admin | Counts, organisations (provision), users (search, place) |

Wrong-role visitors see the ordinary "Not found" page. Staff pages are
loaded on demand, so players never download them.

## 3. The editor

- **Sections:** Basics · Patient & vitals · History · Timeline ·
  Investigations & consults · Symptoms · Answer & rules, with a side
  nav and a sticky status bar (status, "Saved · vN" or "Unsaved
  changes", Save, Submit for review, Preview, Delete).
- **Rows** are added, removed and moved with buttons, so everything
  works by keyboard. A row's place in its list is its position. The
  timeline (by day and time) and symptoms (known from the start, then
  by the action that reveals them) are ordered by the server, so they
  have no Up/Down buttons.
- **New rows** carry a client key (`new-3`) until saved, so a symptom
  can be "revealed by" an investigation added in the same save.
- **Problems** from the server come back as `{field, message}` pairs
  with API paths (`actions[1].cost`). Each links to its input, which
  is marked `aria-invalid` and described by the message. Blank or
  fractional numbers are caught before anything is sent.
- **Locks:** a case in review or published is read-only. A played case
  keeps its stored rows and freezes the answer, starting moves, hint
  limit, difficulty, action kind and cost, and what reveals each
  symptom (and which are key). A new symptom needs a new action to
  reveal it, so past attempts never gain one they didn't see.
- **Saving** locks the form until the reply arrives, since the reply
  replaces it.
- **Leaving** with unsaved changes asks first (in the app, and the
  browser's own prompt on close or reload).

## 4. API

All routes take the caller's role and org from their profile, never
the request (S3, S5). Another org's rows are the same 404 as missing
ones. Bodies are validated (S13): text up to 5,000 characters, up to
50 rows per list, and the API-wide 100 kB request cap.

**Authoring — `/author/cases`** (author, org admin, admin; players 403)

| Route | Does |
|---|---|
| `GET ?status=` | Cases in the caller's org (all orgs for admins). `?status=in_review` is the review queue |
| `POST` | Create a draft from a document (same body as `PUT`, no version) |
| `GET /{id}` | The editor document, answer included, plus `nextStatuses` the caller may move to |
| `PUT /{id}` | Save the whole document; body has `version` |
| `DELETE /{id}` | A draft nobody has played |
| `POST /{id}/status` | `{to, note?}` — submit, reject (note required), approve, unpublish |
| `GET /{id}/history` | Status changes: who, when, note |
| `GET /{id}/preview` | Players' view with every result, symptom links and the answer |

**Membership**

| Route | Who | Does |
|---|---|---|
| `PATCH /me` | everyone | `{displayName}`; blank clears it |
| `POST /me/org` / `DELETE /me/org` | players | Join with `{code}` (typed any way) / leave |
| `GET /org`, `POST /org/join-code` | org admin | The org with code and counts; rotate the code |
| `GET /org/members`, `PATCH`/`DELETE /org/members/{id}` | org admin | Members; `{role: player \| author}`; remove |
| `GET /admin/stats` | admin | Orgs, users by role, cases by status, attempts in progress |
| `GET`/`POST /admin/orgs`, `GET /admin/orgs/{id}` | admin | List; provision `{name, orgAdminEmail?}`; one org with members |
| `GET /admin/users?q=&page=`, `PATCH /admin/users/{id}` | admin | Search (25 a page); `{role, organizationId}` |

**New error codes**

| Code | Status | Meaning |
|---|---|---|
| `INVALID_CASE` | 400 | A draft the database would refuse; `problems` lists why |
| `CASE_NOT_READY` | 422 | Incomplete for review or publishing; `problems` lists every gap |
| `CASE_HAS_ATTEMPTS` | 409 | Change not allowed once played (or delete); `problems` names fields |
| `EDIT_CONFLICT` | 409 | The save named an old version |
| `CASE_LOCKED` | 409 | Saving or deleting a case that isn't a draft |
| `UNKNOWN_ROW` | 400 | A row id the case doesn't own (or sent twice) |
| `NOTE_REQUIRED` | 400 | Sending a case back without a note |
| `INVALID_CODE` | 404 | Wrong join code (same reply if it can't be a code at all) |
| `ALREADY_IN_ORG` / `NOT_IN_ORG` | 409 | Join while in one / leave while in none |
| `INVALID_ROLE` | 400 | A role that can't sit in that org (e.g. a player in the internal org) |
| `ORG_EXISTS` | 409 | Provisioning a name that's taken |
| `EMAIL_NOT_FOUND` | 404 | Provisioning with an unknown org admin email |
| `EMAIL_AMBIGUOUS` | 409 | More than one profile has that email (a lagging copy); place the org admin from the user list |

## 5. Rules (S4, S5, S12)

- **Lifecycle** (`server/app/domain/case_status.py`, from Phase 2):
  authors and org admins submit; org admins reject, approve their
  org's org-only cases and unpublish; only internal admins publish a
  `public` case. Every move writes `case_status_changes`.
- **Readiness** (`domain/case_document.py`): at least one history
  section, vital sign and timeline event; two investigations; one
  consult per free hint; a key symptom; the answer; every required
  text filled in.
- **Roles** (`domain/membership.py`): org admins move members of their
  own org between player and author, or remove them; internal admins
  place anyone where the role fits the org (admins internal, org
  admins and players universities, authors either); nobody changes
  their own role. Every change writes `role_changes`.
- **Join codes:** 8 characters from 31 that can't be misread (no
  0/O/1/I/L), shown as `XXXX-XXXX`, made with `secrets`. Rotating
  retires the old code at once. Rate-limiting wrong codes is Phase 6.

## 6. Server changes

- **Migration** `20261103120000_authoring.sql`: `users.email` (from
  the verified token; backfilled) and `display_name`;
  `organizations.join_code` (universities only) and
  `join_code_rotated_at`; append-only `role_changes`; `cases.version`;
  `case_status_changes.note`. The API role may now update only a
  user's role, org, email and display name, and can't delete users or
  organisations.
- **Seed:** an org admin for Northfield, a second university
  (Southbank) with its own author, display names and join codes.
- **Saving** (`db/authoring.py`): in one transaction the service locks
  the case, checks version and status, runs the draft rules and
  `plan_save`, then writes rows in document order. Kept rows are
  parked first (negated positions, temporary labels and names) so
  reorders and swaps can't trip the unique constraints, and symptom
  links are cleared before deletes so a removed action can't cascade
  into a symptom being re-pointed.
- **Email:** `POST /me` stores the token's `email` claim (a token
  without one gets 401), and any later request whose token carries a
  different address updates it. The copy isn't unique — Supabase Auth
  owns that — so a stale address can never block someone's sign-up.
- **Audit history keeps orgs:** `role_changes` points at organisations
  with `on delete restrict`, so an org with history can't be deleted
  and its history is never blanked.

## 7. The files

- **Server:** `domain/{case_document,membership}.py`,
  `db/{authoring,members}.py`, `services/{authoring,members}.py`,
  `api/{author_schemas,member_schemas}.py`,
  `api/routes/{author,org,admin}.py`.
- **Client:** `author/` (list, editor, sections, fields, form state in
  `caseDoc.js`, preview, history), `review/` (queue, review actions),
  `org/OrgPortal.jsx`, `admin/AdminCentre.jsx`, `pages/Profile.jsx`,
  `auth/RequireRole.jsx`, `lib/{roles,errors}.js`,
  `play/CaseBrief.jsx` (moved out of the play page for the preview).

## 8. Tests

- **Server:** 225 unit tests (domain at 100% line and branch
  coverage) and 147 DB/API tests — org isolation on every authoring
  route, whole-document saves (reorder, label swap, delete, new
  action revealing a new symptom), stale versions, the full review
  lifecycle with audit rows, the played-case lock, join/rotate/leave,
  member management, provisioning and user placement.
- **Client:** 205 Vitest tests — role links and guards, profile, the
  editor's form state and every editor flow, review, preview, portal
  and command centre, with axe checks on each page.
- **Mutation checks:** key rules were broken one at a time to confirm
  a test fails; the few that survived became new tests.
- **Browser (not committed):** the done-when run above, and axe with
  colour contrast on all eight new pages in both themes — all clean,
  no console errors.

## 9. Decisions and what's left

- **Decided this phase** (see the decision log in the PR): everything
  the mockups show, including the portal and command centre; join
  codes; a full sectioned editor; text-only edits for played cases;
  org admins manage player ↔ author; a read-only preview; and
  whole-document saves with a version number.
- **Left:**
  - Rate-limiting join-code guesses, CORS and security headers:
    Phase 6.
  - Committed Playwright E2E tests: Phase 7.
  - Case versioning (copy a played case to restructure it): not
    planned yet.
  - `npm audit` reports a moderate advisory in `minimatch`, used only
    by ESLint (dev tooling, no fix released yet). Production
    dependencies have none.
