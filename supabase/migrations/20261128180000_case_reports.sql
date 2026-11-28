-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Report a problem with a case (compliance H5): players
--              flag errors, the case's handlers resolve them.

-- --- Reports ---

-- The reporter is kept only for limits and their own export, never
-- shown to handlers (decision 22). Deleting the case deletes its
-- reports (that covers tenant deletion, H2); deleting the reporter or
-- handler keeps the report without them.
create table case_reports (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  case_version integer not null check (case_version > 0),
  reporter_id uuid references users (id) on delete set null,
  category text not null check (category in (
    'clinical_error', 'wording', 'technical', 'inappropriate', 'other'
  )),
  details text not null check (char_length(details) between 1 and 1000),
  status text not null default 'open'
    check (status in ('open', 'resolved')),
  resolution_note text check (char_length(resolution_note) <= 500),
  resolved_by uuid references users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  constraint resolved_has_time
    check ((status = 'resolved') = (resolved_at is not null)),
  constraint open_has_no_note
    check (status = 'resolved' or resolution_note is null)
);

-- One open report per player per case (decision 24)
create unique index case_reports_one_open_idx
  on case_reports (case_id, reporter_id) where status = 'open';
-- The handler queue, newest first
create index case_reports_status_idx
  on case_reports (status, created_at desc);
-- The daily limit and the export look up a reporter's rows
create index case_reports_reporter_idx
  on case_reports (reporter_id, created_at desc);
-- Deleting a handler nulls resolved_by through this foreign key
create index case_reports_resolved_by_idx on case_reports (resolved_by);

-- --- Daily limit ---

-- At most 10 reports per player in any 24 hours (DU005). The advisory
-- lock makes two parallel inserts by one player count each other.
create function case_reports_daily_limit() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.reporter_id is null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('case_reports:' || new.reporter_id));
  if (select count(*) from case_reports
       where reporter_id = new.reporter_id
         and created_at > now() - interval '1 day') >= 10 then
    raise exception 'report limit reached' using errcode = 'DU005';
  end if;
  return new;
end;
$$;

create trigger case_reports_daily_limit
  before insert on case_reports
  for each row execute function case_reports_daily_limit();

revoke all on function case_reports_daily_limit() from public;

-- --- Access ---

-- The API inserts and resolves; only cascades and the retention job
-- delete
alter table case_reports enable row level security;
grant select, insert, update on case_reports to app_api;
create policy api_read on case_reports
  for select to app_api using (true);
create policy api_insert on case_reports
  for insert to app_api with check (true);
create policy api_update on case_reports
  for update to app_api using (true) with check (true);

-- --- Retention ---

-- Resolved reports are kept 1 year after resolving (decision 25);
-- open ones stay until handled
create function app_private.trim_case_reports() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  trimmed integer;
begin
  delete from public.case_reports
   where status = 'resolved' and resolved_at < now() - interval '1 year';
  get diagnostics trimmed = row_count;
  return trimmed;
end;
$$;

-- Same as the audit log migration plus caseReportsTrimmed
create or replace function app_private.record_retention_run(counts jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(counts) <> 'object' or exists (
    select 1 from jsonb_each(counts) as e(key, value)
     where e.key not in (
             'warned', 'warnFailed', 'deleted', 'exempt',
             'orphansPurged', 'authAuditTrimmed', 'auditTrimmed',
             'caseReportsTrimmed'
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

revoke all on function app_private.trim_case_reports()
  from public, anon, authenticated, service_role;
grant execute on function app_private.trim_case_reports()
  to retention_job;
