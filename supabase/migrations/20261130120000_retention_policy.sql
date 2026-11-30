-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Configurable retention (compliance H7): the periods move
--              into a one-row retention_policy table, a university may
--              override the idle period, and the retention functions
--              read both.

-- --- Platform policy ---

-- One row, changed only by a migration (decision 34). No app role has
-- any grant on it: only the definer functions below read it. A later
-- migration that changes idle_days or warn_days must also null
-- users.retention_warned_at for the accounts affected, because their
-- emails gave a date under the old periods.
create table retention_policy (
  id smallint primary key default 1 check (id = 1),
  idle_days integer not null check (idle_days between 365 and 2190),
  warn_days integer not null check (warn_days between 30 and 90),
  orphan_days integer not null check (orphan_days between 1 and 90),
  auth_audit_days integer not null
    check (auth_audit_days between 30 and 730),
  audit_events_days integer not null
    check (audit_events_days between 90 and 2190),
  resolved_reports_days integer not null
    check (resolved_reports_days between 30 and 2190)
);

insert into retention_policy (
  idle_days, warn_days, orphan_days, auth_audit_days,
  audit_events_days, resolved_reports_days
) values (730, 30, 30, 90, 365, 365);

alter table retention_policy enable row level security;
revoke all on retention_policy from service_role;

-- --- Per-university idle period ---

-- Null means the platform default. The bounds are the agreed floor and
-- ceiling (decision 32); the internal org never has an override.
alter table organizations
  add column retention_idle_days integer
    constraint retention_idle_days_bounds
      check (retention_idle_days between 365 and 2190),
  add constraint internal_has_no_retention_override
    check (type = 'university' or retention_idle_days is null);

grant select (organization_id) on users to retention_job;

-- The API may no longer update every column: an idle period changes
-- only through set_org_retention, which audits it and cancels warnings
revoke update on organizations from app_api;
grant update (name, join_code, join_code_rotated_at)
  on organizations to app_api;

-- A warning promised a date under the old organisation's period, so a
-- move cancels it; the next run warns again if still due (decision 35)
create function users_reset_retention_warning() returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.retention_warned_at := null;
  return new;
end;
$$;

create trigger users_reset_retention_warning
  before update of organization_id on users
  for each row
  when (old.organization_id is distinct from new.organization_id)
  execute function users_reset_retention_warning();

revoke all on function users_reset_retention_warning() from public;

-- --- Reading the periods ---

-- Idle days before an account in org (null = no org) is deleted
create function app_private.idle_days(org uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select retention_idle_days from public.organizations
      where id = org),
    (select idle_days from public.retention_policy)
  );
$$;

-- Notice a deletion warning gives, in days
create function app_private.warn_days() returns integer
language sql stable security definer set search_path = '' as $$
  select warn_days from public.retention_policy;
$$;

-- Waits for any change to the period of target's university, and
-- holds off new ones until the transaction ends. A later statement in
-- the caller then reads the committed period. Internal helper.
create function app_private.lock_member_org(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.organizations
   where id = (select organization_id from public.users
                where id = target)
     for share;
end;
$$;

-- Record a sent warning, unless the user came back or their period no
-- longer matches the idle_days the email was written with. True if the
-- mark was written.
create function app_private.mark_warned(target uuid, sent_days integer)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.lock_member_org(target);
  update public.users
     set retention_warned_at = now()
   where id = target
     and retention_warned_at is null
     and app_private.idle_days(organization_id) = sent_days
     and last_active_at < now() - make_interval(
           days => sent_days - app_private.warn_days());
  return found;
end;
$$;

-- --- Retention functions, now reading the policy ---

-- Replacing keeps each function's existing grants. The periods still
-- live in the database, not in arguments, so the job can't widen them.

create or replace function app_private.delete_inactive_account(target uuid)
returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.lock_admins();
  if app_private.is_last_admin(target) then
    return false;
  end if;
  perform app_private.lock_member_org(target);
  perform 1 from public.users
   where id = target
     and last_active_at < now() - make_interval(
           days => app_private.idle_days(organization_id))
     and retention_warned_at <= now() - make_interval(
           days => app_private.warn_days())
     for update;
  if not found then
    return false;
  end if;
  perform app_private.remove_account(target);
  return true;
end;
$$;

create or replace function app_private.purge_orphan_auth_users(
  max_rows integer
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  doomed uuid[];
begin
  select coalesce(array_agg(id), '{}') into doomed
    from (
      select a.id from auth.users a
       where a.created_at < now() - make_interval(days => (
               select orphan_days from public.retention_policy))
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

create or replace function app_private.trim_auth_audit() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from auth.audit_log_entries
   where created_at < now() - make_interval(days => (
           select auth_audit_days from public.retention_policy));
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

create or replace function app_private.trim_audit_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from public.audit_events
   where occurred_at < now() - make_interval(days => (
           select audit_events_days from public.retention_policy));
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

create or replace function app_private.trim_case_reports() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from public.case_reports
   where status = 'resolved'
     and resolved_at < now() - make_interval(days => (
           select resolved_reports_days from public.retention_policy));
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

-- --- Changing a university's period ---

-- Set (or with null days, clear) a university's idle period, writing
-- one audit_events row. If the period in force changes, cancels its
-- members' pending warnings, so nobody is deleted on a date their
-- email didn't give (decision 35).
-- Refuses an unknown org (DU003), the internal org (DU002) and a caller
-- who is not an internal admin (DU004). A no-op change does nothing.
create function app_private.set_org_retention(
  target uuid, actor uuid, days integer
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  org public.organizations;
  before integer;
begin
  if not exists (
    select 1 from public.users where id = actor and role = 'admin'
  ) then
    raise exception 'internal admins only' using errcode = 'DU004';
  end if;

  select * into org from public.organizations
   where id = target for no key update;
  if not found then
    raise exception 'no such organisation' using errcode = 'DU003';
  end if;
  if org.type <> 'university' then
    raise exception 'the internal organisation uses the default'
      using errcode = 'DU002';
  end if;
  if org.retention_idle_days is not distinct from days then
    return;
  end if;

  before := app_private.idle_days(target);
  update public.organizations
     set retention_idle_days = days
   where id = target;
  if app_private.idle_days(target) <> before then
    update public.users
       set retention_warned_at = null
     where organization_id = target
       and retention_warned_at is not null;
  end if;

  insert into public.audit_events (
    actor_id, action, target_type, target_id, organization_id, summary
  ) values (
    actor, 'org.retention_change', 'organization', target, target,
    jsonb_build_object('from', org.retention_idle_days, 'to', days)
  );
end;
$$;

revoke all on function
  app_private.lock_member_org(uuid),
  app_private.mark_warned(uuid, integer),
  app_private.idle_days(uuid),
  app_private.warn_days(),
  app_private.set_org_retention(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function
  app_private.idle_days(uuid),
  app_private.warn_days()
  to app_api, retention_job;
grant execute on function
  app_private.mark_warned(uuid, integer)
  to retention_job;
grant execute on function
  app_private.set_org_retention(uuid, uuid, integer)
  to app_api;
