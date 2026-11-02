-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Phase 5 authoring & review — member emails and names,
--              org join codes, the role-change audit (S4), case edit
--              versions and review notes (S12).

-- --- Users: who is who in member lists ---

-- Copied from the verified login token by the API (it cannot read
-- auth.users); existing profiles are backfilled here
alter table users
  add column email text,
  add column display_name text
    check (length(btrim(display_name)) between 1 and 80);

update users u
   set email = a.email
  from auth.users a
 where a.id = u.id;

alter table users alter column email set not null;

-- Not unique: Supabase Auth owns uniqueness, and this is a copy that
-- can lag behind an email change (refreshed on the user's next
-- request). A unique index would let a stale copy block a sign-up.
create index users_email_idx on users (lower(email));

-- --- Organisations: join codes ---

-- 8 characters, stored without the display dash (XXXX-XXXX). The
-- alphabet drops 0/O, 1/I/L so codes survive being read aloud.
alter table organizations
  add column join_code text unique
    check (join_code ~ '^[2-9A-HJKMNP-Z]{8}$'),
  add column join_code_rotated_at timestamptz,
  -- Players join universities; the internal team is staff-only
  add constraint join_code_only_universities
    check (join_code is null or type = 'university');

-- --- Role & membership audit (S4, append-only) ---

create table role_changes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  changed_by uuid references users (id) on delete set null,
  from_role user_role not null,
  to_role user_role not null,
  -- Restrict, not set null: an org with history keeps it (and the
  -- check below could not hold for a join whose org vanished)
  from_org_id uuid references organizations (id) on delete restrict,
  to_org_id uuid references organizations (id) on delete restrict,
  reason text not null check (
    reason in ('join', 'leave', 'promote', 'demote', 'remove', 'assign')
  ),
  changed_at timestamptz not null default now(),
  -- Something must actually change
  check (
    from_role <> to_role
    or from_org_id is distinct from to_org_id
  )
);

create index role_changes_user_id_idx
  on role_changes (user_id, changed_at);

-- --- Cases: edit versions & review notes ---

-- Bumped by every save; a save naming an older version is refused,
-- so two editors never silently overwrite each other
alter table cases
  add column version integer not null default 1 check (version > 0);

-- Why a case was sent back; the API requires one on reject
alter table case_status_changes
  add column note text check (length(btrim(note)) between 1 and 2000);

-- --- Security (S9, S18) ---

-- Least privilege: the API edits only these user columns (never
-- accepted_terms_at or id) and never deletes users or orgs
revoke update, delete on users from app_api;
grant update (role, organization_id, email, display_name) on users
  to app_api;
revoke delete on organizations from app_api;

grant select, insert on role_changes to app_api;

alter table role_changes enable row level security;

create policy api_read on role_changes
  for select to app_api using (true);
create policy api_insert on role_changes
  for insert to app_api with check (true);
