-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Tenant offboarding (compliance H2): the audit_events
--              table (started here, extended by H3) and the function
--              that deletes a university with its cases and members.

-- --- Audit events (append-only) ---

-- One row per sensitive action. The org id has no foreign key, so the
-- record outlives the org it describes. summary holds counts and
-- names of things, never personal data or case text.
create table audit_events (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references users (id) on delete set null,
  action text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  target_type text not null check (target_type ~ '^[a-z_]+$'),
  target_id uuid,
  organization_id uuid,
  summary jsonb not null default '{}'
    check (
      jsonb_typeof(summary) = 'object'
      and pg_column_size(summary) <= 4096
    ),
  occurred_at timestamptz not null default now()
);

create index audit_events_occurred_at_idx on audit_events (occurred_at);
create index audit_events_actor_id_idx on audit_events (actor_id);

alter table audit_events enable row level security;

-- Append-only for the API: no update or delete grant, ever
grant select, insert on audit_events to app_api;

create policy api_read on audit_events
  for select to app_api using (true);
create policy api_insert on audit_events
  for insert to app_api with check (true);

-- --- Delete a university ---

-- Delete a university for good (decision 1): every session on its
-- cases, its cases, every member's sign-in account (cascades remove
-- their profile, attempts and notes), the role history that points at
-- it, and the org. Writes one audit_events row with counts and returns
-- the same summary. Refuses an unknown org (DU003), the internal org
-- (DU002) and a caller who is not an internal admin (DU004). Runs in
-- the caller's transaction, so any failure undoes all of it.
create function app_private.delete_org(target uuid, actor uuid)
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

revoke all on function app_private.delete_org(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_private.delete_org(uuid, uuid) to app_api;
