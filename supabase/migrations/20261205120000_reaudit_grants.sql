-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Seeds the diagnosis categories for every environment
--              (C8) and trims grants the API and job never use (H16).

-- --- Diagnosis categories ---

-- Published cases and submissions need these rows, so a database built
-- from migrations alone must have them. Seed data used to hold them.
insert into hypothesis_categories (slug, name) values
  ('adverse-drug-reaction', 'Adverse Drug Reaction'),
  ('drug-interaction', 'Drug Interaction'),
  ('cardiovascular', 'Cardiovascular'),
  ('endocrine', 'Endocrine'),
  ('infection', 'Infection'),
  ('iatrogenic-error', 'Iatrogenic Error'),
  ('neurological', 'Neurological'),
  ('toxic-exposure', 'Toxic Exposure')
-- Slug or name already there (e.g. added by hand): keep that row
on conflict do nothing;

-- The API only reads them
revoke insert, update, delete on hypothesis_categories from app_api;
drop policy api_all on hypothesis_categories;
create policy api_read on hypothesis_categories
  for select to app_api using (true);

-- --- Attempts ---

-- Deleting an attempt would cascade into the append-only moves and
-- submissions, and a free UPDATE could flip is_practice after the
-- fact. The API only saves progress and the reveal time.
revoke update, delete on player_sessions from app_api;
grant update (
  moves_remaining, points_remaining, status, completed_at, revealed_at
) on player_sessions to app_api;

-- --- Reports ---

-- Handlers resolve and reopen; who filed what, and when, never changes
revoke update on case_reports from app_api;
grant update (status, resolution_note, resolved_by, resolved_at)
  on case_reports to app_api;

-- --- Retention job ---

-- Warnings are recorded through app_private.mark_warned, which checks
-- the user is still idle; the direct write path is no longer needed
revoke update on users from retention_job;
drop policy job_warn on users;
