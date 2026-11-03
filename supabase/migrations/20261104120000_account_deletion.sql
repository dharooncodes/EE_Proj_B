-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Phase 6 account deletion and retention (S21) — activity
--              columns, the retention_job role, and the app_private
--              functions that may delete sign-in accounts.

-- --- Activity & retention columns ---

-- Written by the API at most once a day per user (on profile load).
-- Existing profiles start "active now", so nobody is warned on day one.
alter table users
  add column last_active_at timestamptz not null default now(),
  add column retention_warned_at timestamptz;

create index users_last_active_at_idx on users (last_active_at);

grant update (last_active_at, retention_warned_at) on users to app_api;

-- --- Indexes for the deletion cascades ---

-- Deleting a user nulls or removes rows through these foreign keys;
-- without an index each delete would scan the whole table
create index cases_created_by_idx on cases (created_by);
create index case_status_changes_changed_by_idx
  on case_status_changes (changed_by);
create index role_changes_changed_by_idx on role_changes (changed_by);
create index player_sessions_user_id_idx on player_sessions (user_id);

-- --- Cases: removing the author is not an edit ---

-- Like set_updated_at, but a change to created_by alone (its author's
-- account being deleted) keeps updated_at, so the case doesn't jump
-- to the top of "recently edited" lists
create function cases_touch_updated_at() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'created_by' - 'updated_at')
     is distinct from (to_jsonb(old) - 'created_by' - 'updated_at') then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;

drop trigger cases_set_updated_at on cases;

create trigger cases_set_updated_at
  before update on cases
  for each row execute function cases_touch_updated_at();

-- --- Functions start closed (S9 fix) ---

-- The security migration's `alter default privileges in schema public
-- revoke ... from public` could never take PUBLIC's built-in EXECUTE
-- away: per-schema defaults only ADD to the global ones. So functions
-- created after it were callable by anon/authenticated (members of
-- PUBLIC). Remove the default globally, and from this new function.
alter default privileges revoke execute on functions from public;
revoke all on function cases_touch_updated_at()
  from public, anon, authenticated;

-- --- Retention job role (S18, S21) ---

-- Group role for the daily retention job's login user (created in
-- seed.sql locally, by hand in production). It sees only what the job
-- needs and is NOT a member of app_api.
do $$
begin
  if not exists (select from pg_roles where rolname = 'retention_job')
  then
    create role retention_job nologin;
  end if;
end;
$$;

grant usage on schema public to retention_job;

grant select (
  id, email, display_name, role, last_active_at, retention_warned_at
) on users to retention_job;
grant update (retention_warned_at) on users to retention_job;

create policy job_read on users
  for select to retention_job using (true);
create policy job_warn on users
  for update to retention_job using (true) with check (true);

-- --- app_private: functions that may delete accounts ---

-- Not exposed by Supabase's REST API (only `public` is). Only the API
-- and the job may use it, each only its own functions (granted below).
create schema app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to app_api, retention_job;

-- Every function here runs as its owner (SECURITY DEFINER) with an
-- empty search_path, so each table is named with its schema

-- Serialises everything that could remove an internal admin, so two
-- concurrent removals can't both see "another admin exists". Held
-- until the caller's transaction ends.
create function app_private.lock_admins() returns void
language sql set search_path = '' as $$
  select pg_advisory_xact_lock(6021001);
$$;

-- True when `target` is the only internal admin left
create function app_private.is_last_admin(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
           select 1 from public.users
            where id = target and role = 'admin'
         )
     and (select count(*) from public.users where role = 'admin') = 1;
$$;

-- Remove a sign-in account and its auth audit rows (email + IP);
-- foreign-key cascades remove the profile and everything under it.
-- Internal: callable only by the functions below.
create function app_private.remove_account(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.audit_log_entries
   where payload ->> 'actor_id' = target::text
      or payload -> 'traits' ->> 'user_id' = target::text;
  delete from auth.users where id = target;
end;
$$;

-- Does a sign-in account exist? Lets the API tell "no profile yet"
-- (403, finish sign-up) from "account deleted" (401, sign out) without
-- any read access to the auth schema.
create function app_private.account_exists(target uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users where id = target);
$$;

-- Self-service delete (DELETE /me). The API passes the id from the
-- verified token. Refuses the last internal admin (DU001).
create function app_private.delete_account(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.lock_admins();
  if app_private.is_last_admin(target) then
    raise exception 'last internal admin' using errcode = 'DU001';
  end if;
  perform app_private.remove_account(target);
end;
$$;

-- Retention delete: only if the user is STILL inactive for 730 days
-- and was warned at least 30 days ago. The periods live here, not in
-- arguments, so the job can't widen them. The row lock waits for any
-- in-flight activity update and then re-checks against it.
create function app_private.delete_inactive_account(target uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.lock_admins();
  if app_private.is_last_admin(target) then
    return false;
  end if;
  perform 1 from public.users
   where id = target
     and last_active_at < now() - interval '730 days'
     and retention_warned_at <= now() - interval '30 days'
     for update;
  if not found then
    return false;
  end if;
  perform app_private.remove_account(target);
  return true;
end;
$$;

-- Sign-ups that never created a profile, older than 30 days, oldest
-- first, at most max_rows (capped at 500). Returns how many went.
-- Set-based: one pass over the audit log for the whole batch, not one
-- per account (the auth tables are Supabase's, so we can't index them).
create function app_private.purge_orphan_auth_users(max_rows integer)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  doomed uuid[];
begin
  select coalesce(array_agg(id), '{}') into doomed
    from (
      select a.id from auth.users a
       where a.created_at < now() - interval '30 days'
         and not exists (select 1 from public.users u where u.id = a.id)
       order by a.created_at
       limit least(greatest(max_rows, 0), 500)
    ) as picked;
  delete from auth.audit_log_entries
   where payload ->> 'actor_id' = any(doomed::text[])
      or payload -> 'traits' ->> 'user_id' = any(doomed::text[]);
  delete from auth.users where id = any(doomed);
  return cardinality(doomed);
end;
$$;

-- Auth audit rows (emails, IPs) are kept for 90 days. Returns how many
-- were removed.
create function app_private.trim_auth_audit() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from auth.audit_log_entries
   where created_at < now() - interval '90 days';
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

-- --- Who may call what ---

-- Functions are executable by PUBLIC by default; take that away from
-- everyone, including Supabase's own roles, then grant one by one
revoke all on all functions in schema app_private
  from public, anon, authenticated, service_role;

grant execute on function app_private.lock_admins() to app_api;
grant execute on function app_private.account_exists(uuid) to app_api;
grant execute on function app_private.delete_account(uuid) to app_api;

grant execute on function
  app_private.delete_inactive_account(uuid),
  app_private.purge_orphan_auth_users(integer),
  app_private.trim_auth_audit()
  to retention_job;
