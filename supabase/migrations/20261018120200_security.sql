-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Database security — Row-Level Security on every table
--              (S9) and a least-privilege role for the API (S18).

-- --- API role (S18) ---

-- Group role the Express API's login user joins. NOLOGIN: nobody
-- connects as app_api directly. Locally the login user is created in
-- seed.sql; in production it is created once by hand (no password in
-- git). It gets no access to Supabase's auth schema.
do $$
begin
  if not exists (select from pg_roles where rolname = 'app_api') then
    create role app_api nologin;
  end if;
end;
$$;

grant usage on schema public to app_api;

-- --- Lock out the public Supabase roles (S9) ---

-- anon / authenticated are what the browser's public key maps to.
-- The frontend never queries the database directly, so they get
-- nothing on our tables, views or functions.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public
  from public, anon, authenticated;

-- Supabase grants new public-schema objects to these roles by
-- default; stop that so future tables start locked down too
alter default privileges in schema public
  revoke all on tables from anon, authenticated;
alter default privileges in schema public
  revoke all on sequences from anon, authenticated;
alter default privileges in schema public
  revoke all on functions from public, anon, authenticated;

-- --- API privileges: only what each table needs ---

-- Reference and content tables: full CRUD (authoring API, Phase 5)
grant select, insert, update, delete on
  organizations, users, hypothesis_categories, cases,
  patient_history, vital_signs, timeline_events,
  investigation_actions, symptoms, player_sessions, session_notes
  to app_api;

-- Append-only: a move or a submission can never be edited or removed
grant select, insert on session_actions, submissions to app_api;

grant select on player_stats to app_api;

-- --- Row-Level Security (S9) ---

-- Enabled on every table. With RLS on, a role sees NO rows unless a
-- policy lets it — so anon/authenticated (no policies) see nothing
-- even if a grant is added by mistake. The API's authorization lives
-- in app code (BUILD_PLAN §6); RLS is the second lock behind it.
alter table organizations enable row level security;
alter table users enable row level security;
alter table hypothesis_categories enable row level security;
alter table cases enable row level security;
alter table patient_history enable row level security;
alter table vital_signs enable row level security;
alter table timeline_events enable row level security;
alter table investigation_actions enable row level security;
alter table symptoms enable row level security;
alter table player_sessions enable row level security;
alter table session_actions enable row level security;
alter table session_notes enable row level security;
alter table submissions enable row level security;

create policy api_all on organizations
  for all to app_api using (true) with check (true);
create policy api_all on users
  for all to app_api using (true) with check (true);
create policy api_all on hypothesis_categories
  for all to app_api using (true) with check (true);
create policy api_all on cases
  for all to app_api using (true) with check (true);
create policy api_all on patient_history
  for all to app_api using (true) with check (true);
create policy api_all on vital_signs
  for all to app_api using (true) with check (true);
create policy api_all on timeline_events
  for all to app_api using (true) with check (true);
create policy api_all on investigation_actions
  for all to app_api using (true) with check (true);
create policy api_all on symptoms
  for all to app_api using (true) with check (true);
create policy api_all on player_sessions
  for all to app_api using (true) with check (true);
create policy api_all on session_notes
  for all to app_api using (true) with check (true);

-- Append-only tables: read and insert policies only
create policy api_read on session_actions
  for select to app_api using (true);
create policy api_insert on session_actions
  for insert to app_api with check (true);
create policy api_read on submissions
  for select to app_api using (true);
create policy api_insert on submissions
  for insert to app_api with check (true);
