-- Author:      Wajid Ali Saleem Chaudhry
-- Description: The API inserts and updates only the case columns it
--              writes, the consent rule covers published cases, and
--              deleting a case's actions uses an index.

-- --- Case columns ---

-- Owner, author and creation date never change through the API, and
-- updated_at is set by its trigger. A new column the API must write
-- needs its own grants.
revoke insert, update on cases from app_api;

-- A new case always starts as a draft: status isn't listed
grant insert (
  organization_id, created_by,
  title, summary, discipline_id, difficulty, visibility,
  starting_moves, hint_limit, correct_category_id,
  patient_name, patient_age, patient_sex, patient_occupation
) on cases to app_api;

grant update (
  title, summary, discipline_id, difficulty, visibility, status,
  starting_moves, hint_limit, correct_category_id,
  patient_name, patient_age, patient_sex, patient_occupation,
  version, content_version, content_changed_at,
  public_consent_by, public_consent_at,
  clinical_reviewer_name, clinical_reviewer_credentials,
  clinical_reviewed_on, clinical_reviewed_version
) on cases to app_api;

-- --- Public-share consent ---

-- As before, plus: a university's published case can't switch to
-- public either. The switch itself clears any consent, so the case
-- has to go back through review. Other updates to a live case are
-- left alone.
create or replace function cases_public_consent() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.status = 'draft' and old.status <> 'draft')
     or new.visibility <> old.visibility then
    new.public_consent_by = null;
    new.public_consent_at = null;
  end if;
  if new.public_consent_at is not null
     and old.public_consent_at is null
     and new.status <> 'in_review' then
    raise exception 'public consent is given on a case in review'
      using errcode = 'check_violation';
  end if;
  if new.status = 'published'
     and new.visibility = 'public'
     and (old.status <> 'published' or old.visibility <> 'public')
     and new.public_consent_at is null
     and exists (
       select from organizations o
        where o.id = new.organization_id and o.type = 'university'
     ) then
    raise exception 'a university must approve public sharing first'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- --- Moves by action ---

-- Deleting an action checks for moves that used it through this
-- foreign key; the primary key starts with session_id, so can't help
create index session_actions_case_action_idx
  on session_actions (case_id, investigation_action_id);
