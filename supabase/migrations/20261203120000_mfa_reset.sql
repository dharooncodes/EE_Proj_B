-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Admin reset of two-step sign-in (M4), the way back in
--              for someone who lost their authenticator. The function
--              owner needs delete on auth.mfa_factors and
--              auth.sessions; check that on a hosted project.

-- Remove target's authenticators and end their sessions (refresh
-- tokens cascade), writing one audit_events row with the counts.
-- Refuses a caller who is not an internal admin (DU004), resetting
-- yourself (DU006), an account with no verified factor (DU007) and an
-- unknown user (DU008). Runs in the caller's transaction.
create function app_private.reset_mfa(target uuid, actor uuid)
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

  select organization_id into org_id from public.users
   where id = target for update;
  if not found then
    raise exception 'no such user' using errcode = 'DU008';
  end if;

  -- Only verified factors count as two-step sign-in being set up
  select count(*) into factor_count from auth.mfa_factors
   where user_id = target and status = 'verified';
  if factor_count = 0 then
    raise exception 'two-step sign-in is not set up'
      using errcode = 'DU007';
  end if;

  -- Unfinished enrolments go too; challenges cascade
  delete from auth.mfa_factors where user_id = target;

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

revoke all on function app_private.reset_mfa(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_private.reset_mfa(uuid, uuid) to app_api;
