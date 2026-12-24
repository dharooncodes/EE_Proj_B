-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Deleting a university keeps other universities' join
--              records. Their exports date each membership from
--              role_changes (H2), and a direct move from the deleted
--              university was the only record of it.

-- Same as before, except for the moves between two orgs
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

  -- Moves between this org and another belong to the other one's
  -- history too, so they stay, as a join from or a leave to no org
  update public.role_changes set from_org_id = null
   where from_org_id = target and to_org_id <> target;
  update public.role_changes set to_org_id = null
   where to_org_id = target and from_org_id <> target;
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
