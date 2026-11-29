-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Clinical review metadata (compliance H6): who reviewed
--              a case, their credentials and when. Required to
--              publish, must postdate the last content change, and
--              counts as overdue 24 months after its date.

-- --- Review columns ---

-- Free text (decision 6): the reviewer need not have an account. All
-- three are set together or not at all.
alter table cases
  add column clinical_reviewer_name text,
  add column clinical_reviewer_credentials text,
  add column clinical_reviewed_on date,
  add column content_changed_at timestamptz,
  add constraint clinical_review_complete check (
    (clinical_reviewer_name is null
      and clinical_reviewer_credentials is null
      and clinical_reviewed_on is null)
    or (clinical_reviewer_name is not null
      and clinical_reviewer_credentials is not null
      and clinical_reviewed_on is not null)
  ),
  add constraint clinical_reviewer_name_length check (
    char_length(btrim(clinical_reviewer_name)) between 1 and 120
  ),
  add constraint clinical_reviewer_credentials_length check (
    char_length(btrim(clinical_reviewer_credentials)) between 1 and 120
  );

-- When the content last changed. Status changes also bump updated_at,
-- so the review date is compared against this instead. Existing cases
-- start from their last update; the API moves it on content saves.
update cases set content_changed_at = updated_at;
alter table cases
  alter column content_changed_at set not null,
  alter column content_changed_at set default now();

-- --- Enforcement ---

-- A review date can't be in the future, and a case can't be published
-- without a review that covers its current content and is not overdue
-- (24 months). Days are UTC, matching the API's clock. A published
-- case can be re-reviewed but not unreviewed. Update only: seed data
-- inserts published cases directly, and cases published before H6
-- stay live until their next publish (decision 28).
create function cases_clinical_review() returns trigger
language plpgsql
set search_path = public
as $$
declare
  today date := (now() at time zone 'utc')::date;
begin
  if new.clinical_reviewed_on is distinct from old.clinical_reviewed_on
     and new.clinical_reviewed_on > today then
    raise exception 'a clinical review date cannot be in the future'
      using errcode = 'check_violation';
  end if;
  if new.status = 'published'
     and (old.status <> 'published'
          or new.clinical_reviewed_on is distinct from
             old.clinical_reviewed_on) then
    if new.clinical_reviewed_on is null then
      raise exception 'a published case needs a clinical review'
        using errcode = 'check_violation';
    end if;
    if new.clinical_reviewed_on
       < (new.content_changed_at at time zone 'utc')::date then
      raise exception 'the clinical review predates the last edit'
        using errcode = 'check_violation';
    end if;
    if new.clinical_reviewed_on + interval '24 months' <= today then
      raise exception 'the clinical review is overdue'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger cases_clinical_review
  before update on cases
  for each row execute function cases_clinical_review();

revoke all on function cases_clinical_review() from public;

-- Staff filter on overdue reviews by date
create index cases_clinical_reviewed_on_idx
  on cases (clinical_reviewed_on);

-- --- A review is not an edit ---

-- Recording a review keeps updated_at, like public consent (H4)
create or replace function cases_touch_updated_at() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at'
        - 'clinical_reviewer_name' - 'clinical_reviewer_credentials'
        - 'clinical_reviewed_on')
     is distinct from
     (to_jsonb(old) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at'
        - 'clinical_reviewer_name' - 'clinical_reviewer_credentials'
        - 'clinical_reviewed_on') then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;
