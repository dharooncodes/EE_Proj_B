-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Audit log (compliance H3): audit rows kept for one year,
--              trimmed by the retention job, which also records what
--              each run did (counts only) through a definer function.

-- --- Lookups for the admin audit view ---

create index audit_events_org_occurred_idx
  on audit_events (organization_id, occurred_at desc);
create index audit_events_action_occurred_idx
  on audit_events (action, occurred_at desc);

-- --- Retention ---

-- Audit rows are kept for one year (decision 13). Returns how many
-- were removed. retention_job has no grant on audit_events itself.
create function app_private.trim_audit_events() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from public.audit_events
   where occurred_at < now() - interval '1 year';
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

-- One retention.run row with the run's counts. Only whole numbers
-- under known keys are accepted, so no name or email can be logged.
create function app_private.record_retention_run(counts jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(counts) <> 'object' or exists (
    select 1 from jsonb_each(counts) as e(key, value)
     where e.key not in (
             'warned', 'warnFailed', 'deleted', 'exempt',
             'orphansPurged', 'authAuditTrimmed', 'auditTrimmed'
           )
        or jsonb_typeof(e.value) <> 'number'
        or e.value::text !~ '^[0-9]+$'
  ) then
    raise exception 'retention counts only' using errcode = '22023';
  end if;
  insert into public.audit_events (action, target_type, summary)
  values ('retention.run', 'retention', counts);
end;
$$;

revoke all on function
  app_private.trim_audit_events(),
  app_private.record_retention_run(jsonb)
  from public, anon, authenticated, service_role;
grant execute on function
  app_private.trim_audit_events(),
  app_private.record_retention_run(jsonb)
  to retention_job;
