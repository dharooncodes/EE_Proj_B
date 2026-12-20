-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Clear audit_events.target_id when the account it names
--              is removed, so deleted users leave no id behind.

-- Partial index so clearing an account's rows is a lookup, not a scan
-- of the whole log while the admin lock is held
create index audit_events_user_target_idx
  on audit_events (target_id) where target_type = 'user';

-- Same as before, plus the audit rows that name the account as their
-- target. audit_events has no foreign key on target_id and the API role
-- cannot update it, so the definer function does it here.
create or replace function app_private.remove_account(target uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.audit_log_entries
   where payload ->> 'actor_id' = target::text
      or payload -> 'traits' ->> 'user_id' = target::text;
  update public.audit_events set target_id = null
   where target_type = 'user' and target_id = target;
  delete from auth.users where id = target;
end;
$$;

-- Deleting a university removes its members without remove_account, so
-- it clears their audit targets itself (rest of the body unchanged).
create or replace function app_private.delete_org(target uuid, actor uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  org public.organizations;
  members uuid[];
  attempts integer;
  case_count integer;
  summary jsonb;
begin
  if not exists (
    select 1 from public.users where id = actor and role = 'admin'
  ) then
    raise exception 'internal admins only' using errcode = 'DU004';
  end if;

  -- The lock makes a join-code join wait, then fail on the gone org
  select * into org from public.organizations
   where id = target for update;
  if not found then
    raise exception 'no such organisation' using errcode = 'DU003';
  end if;
  if org.type <> 'university' then
    raise exception 'the internal organisation cannot be deleted'
      using errcode = 'DU002';
  end if;

  select coalesce(array_agg(id), '{}') into members
    from (
      select id from public.users
       where organization_id = target
         for update
    ) as locked;

  -- Sessions restrict case deletion, so they go first; their moves,
  -- notes, questions and answers cascade
  delete from public.player_sessions
   where case_id in (
     select id from public.cases where organization_id = target
   );
  get diagnostics attempts = row_count;

  delete from public.cases where organization_id = target;
  get diagnostics case_count = row_count;

  delete from auth.audit_log_entries
   where payload ->> 'actor_id' = any(members::text[])
      or payload -> 'traits' ->> 'user_id' = any(members::text[]);
  update public.audit_events set target_id = null
   where target_type = 'user' and target_id = any(members);
  delete from auth.users where id = any(members);

  -- Earlier joins and leaves by people no longer in the org
  delete from public.role_changes
   where from_org_id = target or to_org_id = target;

  delete from public.organizations where id = target;

  summary := jsonb_build_object(
    'name', org.name,
    'members', cardinality(members),
    'cases', case_count,
    'attemptsOnCases', attempts
  );
  insert into public.audit_events (
    actor_id, action, target_type, target_id, organization_id, summary
  ) values (
    actor, 'org.delete', 'organization', target, target, summary
  );
  return summary;
end;
$$;
