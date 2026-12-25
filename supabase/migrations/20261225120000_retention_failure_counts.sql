-- Author:      Wajid Ali Saleem Chaudhry
-- Description: The retention job's audit row also counts the accounts
--              it could not delete and the clean-up steps that failed,
--              and says whether the run stopped early.

-- As before, plus deleteFailed, cleanupFailed and stoppedEarly (0 or 1)
create or replace function app_private.record_retention_run(counts jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(counts) <> 'object' or exists (
    select 1 from jsonb_each(counts) as e(key, value)
     where e.key not in (
             'warned', 'warnFailed', 'deleted', 'deleteFailed', 'exempt',
             'orphansPurged', 'authAuditTrimmed', 'auditTrimmed',
             'caseReportsTrimmed', 'cleanupFailed', 'stoppedEarly'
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
