# Personal data inventory

> **NEEDS LEGAL REVIEW.** Lawful bases and retention periods are
> engineering proposals, not legal advice.

The authoritative list of the personal data Diagnosis Unknown holds.
Update it in the same commit as any migration, API field or browser
storage key that adds, changes or removes personal data. The privacy
notice and the university DPA are built from it.

Last checked against the code: 2026-12-05 (doc drift, M10).

## Roles

- **Public users** sign up themselves and play cases we write. We are
  the **controller**.
- **University tenants** (`organizations.type = 'university'`) enrol
  students with a join code and write their own cases. We are the
  **processor**; the university is the controller and sets retention.
- Cases are fictional or anonymised. Patient fields on `cases` are
  made up and are **not** personal data; the publish attestation (C3)
  guards against real patient data entering.

## Data we store

"Public" is the basis where we are the controller. For university
users the basis is the university's instructions (Article 28).

| Where | Field(s) | Why | Basis (public) | Retention |
|---|---|---|---|---|
| `auth.users` (Supabase) | email, password hash, sign-in times, `user_metadata.accepted_terms` | Login, email verification, password reset | Contract | Until deletion, or the idle period (default 730 days) |
| `auth.mfa_factors` (Supabase) | authenticator name, TOTP secret, dates | Two-step sign-in (M4). Internal admins see whether it is on, not the factor itself | Legitimate interest (security) | Until removed, reset by an internal admin, or deleted with the account |
| `auth.audit_log_entries` | actor id and email, IP, event | Security of sign-in | Legitimate interest | 90 days |
| `auth.users` without a profile | email | Sign-ups that never finished | Contract | 30 days |
| `users` | id, email, role, organization_id | Account and access control | Contract | Account life |
| `users` | display_name, pronouns (optional) | How we address the user | Contract (user-supplied, optional); NEEDS LEGAL REVIEW: Consent is arguable | Account life |
| `users` | accepted_terms_at, terms_version (C1) | Proof of acceptance, and of which version | Legal obligation / legitimate interest | Account life |
| `terms_acceptances` (L1) | user id, terms version, minimum age confirmed, accepted at; one row per acceptance | History of every acceptance, as the terms change | Legal obligation / legitimate interest | Account life (deleted with the account); included in the user's own export. Opening the app without accepting still counts as activity for the inactivity rule |
| `users` | age_confirmed_at, confirmed_min_age (C2) | Proof the user confirmed the minimum age; no date of birth | Legal obligation (Art. 8) | Account life |
| `users` | last_active_at, retention_warned_at | Retention job | Legal obligation (storage limitation) | Account life |
| `users` | ecg_enabled, font | Display preferences | Contract | Account life |
| `users` | leaderboard_nickname (generated, never typed), leaderboard_opt_in_at (M1) | Optional leaderboard: players on the same board, and a university's staff on its own, see the nickname and points only | Consent (opt-in in Settings) | Nickname: account life, cleared on changing organisation. Opt-in time: cleared on opting out or changing organisation or role. Left out of the university export. Pseudonymous, not anonymous: an org admin who changes a member's role or membership could infer their nickname from the board (such changes are recorded in `role_changes` and `audit_events`) |
| `user_avatars` | image (at most 96 KB), content_type, updated_at | Optional profile picture | Consent (user uploads it) | Until removed or account deleted |
| `player_sessions`, `session_actions`, `submissions` | case played, moves, answer, confidence, score, timestamps, practice flag | The game and scores | Contract | Account life |
| `session_notes`, `session_questions` | free text the player types | Case notes and ARIA questions | Contract | Account life |
| `role_changes` | who changed whose role or org, when | Audit (S4) | Legitimate interest | Account life; actor set to null on deletion. Deleting a university removes its rows, except moves to or from another organisation, which stay with the deleted one blanked (they date the other's memberships) |
| `case_status_changes` | who moved a case, when, review note, no-patient-information attestation (C3) | Audit (S12) | Legitimate interest | Kept; actor set to null on deletion. University staff see the name (or email) only of current members of their university, others as "Internal reviewer" or "Former staff"; internal admins see every name |
| `cases.created_by` | author id | Attribution and edit rights | Contract / legitimate interest | Set to null on deletion ("Deleted user"). Name shown to staff by the same rule as `case_status_changes` |
| `cases.public_consent_by`, `public_consent_at` (H4) | id of the university admin who approved public sharing, and when | Proof the university agreed to share the case in the public library | Contract (university agreement) / legitimate interest | Cleared when the case returns to draft; id set to null on deletion, time kept |
| `cases.clinical_reviewer_name`, `clinical_reviewer_credentials`, `clinical_reviewed_on`, `clinical_reviewed_version` (H6) | free-text name and credentials of the clinician who reviewed the case (they need no account), review date, case version reviewed | Shown to players as the case's credit line; proves the content was clinically checked | Legitimate interest (accurate teaching content); the editor tells authors to name only a reviewer who agreed to be credited | Kept with the case; replaced on re-review (once submitted, only by an org admin or admin); deleted with the case or its university (H2). Changes appear in `audit_events` as field names only |
| `case_reports` (H5) | reporter id, case and version, category, free-text details (≤1000 chars), status, handler id, resolution note, timestamps | Players report errors in a case; the case's handlers fix them | Legitimate interest (accurate teaching content) | Open until resolved; deleted 1 year after resolving (retention job) or with the case; reporter and handler ids set to null on deletion. The reporter id is never shown to handlers; included in the user's own export, resolution note too (handlers are told), and without the reporter in the export of the university that owns the case |
| `organizations` | name, join code, `join_code_rotated_at` | Tenant set-up | Contract (with the university) | Contract life |
| `audit_events` (H2, H3) | actor id, action, target id, org id, summary of names and counts only (changed field names and row counts for case saves, never values or free text) | Accountability: case create/save/delete/status/public consent/clinical review, org create/delete, join-code rotation, leaderboard on/off, role changes by an admin, two-step sign-in resets (counts only), retention runs | Legitimate interest | 1 year (retention job trims); actor set to null on deletion. `target_id` has no foreign key; `remove_account` and `delete_org` set it to null for rows about a deleted user (role change, two-step reset), so every deletion path clears it. Read by internal admins only (`GET /admin/audit`) |

## Data outside our database

| Where | Data | Why | Basis (public) | Retention |
|---|---|---|---|---|
| Browser localStorage `diagnosis-unknown-auth` | session tokens | Keep the user signed in | Strictly necessary (PECR-exempt) | Until sign-out |
| Browser localStorage `last-activity` | time of the last input, id of the sign-in | Sign out after 30 minutes without input | Strictly necessary (PECR-exempt) | Until sign-out |
| Browser localStorage `theme`, `ui-settings` | theme, ECG and font choice | Preferences the user asked for | Strictly necessary (PECR-exempt) | Until cleared |
| Cloudflare Turnstile | IP, browser signals, security cookies | Bot protection at sign-up and sign-in | Legitimate interest | Cloudflare's policy |
| API memory | IP or user id in rate-limit counters | Abuse prevention | Legitimate interest | One window (minutes); lost on restart |
| API logs | no IPs, queries, bodies or exception text (S20) | Operations | Legitimate interest | Host log retention |
| Retention emails | email address, deletion date | Warning before deletion | Legal obligation | Sent, not stored |
| Database backups (Supabase) | a copy of everything in the database, including deleted accounts until the backup expires | Disaster recovery | Legitimate interest | Provider's backup period ([backup period]); after any restore, deletions since the backup are applied again before use (runbook, M5) |

There are no analytics, advertising or other non-essential cookies or
trackers. Adding one needs consent first (M6) and an update here.

## Not collected

- Date of birth. The age gate (C2) stores only that the user confirmed
  they meet the minimum age, and when.
- Payment details (no payments exist).
- Real patient data (forbidden; see C3).

## Retention periods

Held in the one-row `retention_policy` table and enforced by the
database functions that read it (H7). Only a migration changes it. A
university can have its own idle period, 365 to 2190 days (1 to 6
years), set by an internal admin on the university's instruction;
each change is an `audit_events` row. Changing it, or moving a user
between organisations, cancels pending warnings, so no account is
deleted on a date its email didn't give. **NEEDS LEGAL REVIEW.**

| Rule | Period |
|---|---|
| Delete an idle account | 730 days without activity (default; per university) |
| Warning before that deletion | at least 30 days |
| Delete a sign-up with no profile | 30 days |
| Trim auth audit rows | 90 days |
| Trim `audit_events` rows | 1 year |
| Delete resolved `case_reports` | 1 year after resolving |

## Rights

| Right | How today |
|---|---|
| Access / portability (Art. 15, 20) | "Download my data" on the Profile page and on the changed-terms screen: `GET /me/export` returns every `users`, `user_avatars`, session, role-change, case-status, case-report and terms-acceptance row about the user as JSON (H1, L1). Each export is recorded in `audit_events` (`user.export`; `org.export` with counts, H19). Sign-in records held by Supabase Auth are on request, as are audit-log rows about the user (such as a two-step reset) |
| Rectification (Art. 16) | Profile page: display name, pronouns, avatar, settings; Settings: new leaderboard name or opt out |
| Erasure (Art. 17) | `DELETE /me` (password re-entered) |
| University instructions | Internal admin "Export" (`GET /admin/orgs/{id}/export`, recent password: members, cases with the problem reports on them but not who sent them, and the attempts members made while they belonged to it) then "Delete" (`DELETE /admin/orgs/{id}`, exact name typed + recent password): deletes the org's cases and all attempts on them, every member account, its role history (except moves to or from another organisation) and the org; one `audit_events` row with counts (H2) |
