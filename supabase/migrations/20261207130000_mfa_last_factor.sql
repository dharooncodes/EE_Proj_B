-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Two-step sign-in (M4): Supabase Auth can't remove an
--              internal admin's last authenticator, and a reset counts
--              what it really deleted. Triggers on the auth schema are
--              Supabase's to allow; check this on a hosted project.

-- --- Last authenticator ---

-- The page hides "Remove" on an admin's last authenticator, but the
-- call behind it goes straight to Supabase Auth. Without one, a stolen
-- password could enrol its own. Definer: Auth can't read public.users.
create function app_private.keep_admin_factor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  user_role text;
begin
  -- Deleting the account cascades here after its row has gone
  if not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  -- Locked whatever the role: a removal waits for a promotion in
  -- progress (and the other way round), and two removals take turns
  select role::text into user_role from public.users
    where id = old.user_id for update;
  if user_role = 'admin' and not exists (
    select 1 from auth.mfa_factors
     where user_id = old.user_id
       and status = 'verified'
       and id <> old.id
  ) then
    raise exception 'an admin needs an authenticator'
      using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke all on function app_private.keep_admin_factor()
  from public, anon, authenticated, service_role;

-- Only Auth's own connection: the admin reset, account deletion and
-- database maintenance connect as other users
create trigger keep_admin_factor
  before delete on auth.mfa_factors
  for each row
  when (old.status = 'verified' and session_user = 'supabase_auth_admin')
  execute function app_private.keep_admin_factor();

-- --- Reset count ---

-- Remove target's authenticators and end their sessions (refresh
-- tokens cascade), writing one audit_events row with the counts.
-- Refuses a caller who is not an internal admin (DU004), resetting
-- yourself (DU006), an account with no verified factor (DU007) and an
-- unknown user (DU008). Runs in the caller's transaction. Replaces
-- 20261203120000_mfa_reset.sql: the factors are counted from the
-- delete, so one verified half way through is not missed.
create or replace function app_private.reset_mfa(target uuid, actor uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  org_id uuid;
  factor_count integer;
  session_count integer;
  summary jsonb;
begin
  -- Same order as role changes: no deadlock with one, and the actor
  -- can't be demoted half way through
  perform app_private.lock_admins();

  if not exists (
    select 1 from public.users where id = actor and role = 'admin'
  ) then
    raise exception 'internal admins only' using errcode = 'DU004';
  end if;
  if target = actor then
    raise exception 'you cannot reset your own' using errcode = 'DU006';
  end if;

  -- Factors before the user row, the order a removal takes them in
  -- (see the trigger above), so the two can't deadlock
  perform 1 from auth.mfa_factors where user_id = target for update;

  select organization_id into org_id from public.users
   where id = target for update;
  if not found then
    raise exception 'no such user' using errcode = 'DU008';
  end if;

  -- Unfinished enrolments go too; challenges cascade. Only verified
  -- factors count as two-step sign-in being set up.
  with gone as (
    delete from auth.mfa_factors where user_id = target
    returning status
  )
  select count(*) filter (where status = 'verified') into factor_count
    from gone;
  if factor_count = 0 then
    -- The raise also undoes the delete above
    raise exception 'two-step sign-in is not set up'
      using errcode = 'DU007';
  end if;

  delete from auth.sessions where user_id = target;
  get diagnostics session_count = row_count;

  summary := jsonb_build_object(
    'factors', factor_count,
    'sessions', session_count
  );
  insert into public.audit_events (
    actor_id, action, target_type, target_id, organization_id, summary
  ) values (
    actor, 'mfa.reset', 'user', target, org_id, summary
  );
  return summary;
end;
$$;
