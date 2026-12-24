-- Author:      Wajid Ali Saleem Chaudhry
-- Description: A clinical review vouches for one version of a case
--              (H6). Any later content change voids it, even on the
--              day of the review.

-- --- A review is not an edit ---

-- As before, plus the two version columns below. Replaced first so
-- the backfill leaves updated_at alone.
create or replace function cases_touch_updated_at() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at'
        - 'clinical_reviewer_name' - 'clinical_reviewer_credentials'
        - 'clinical_reviewed_on' - 'clinical_reviewed_version'
        - 'content_version')
     is distinct from
     (to_jsonb(old) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at'
        - 'clinical_reviewer_name' - 'clinical_reviewer_credentials'
        - 'clinical_reviewed_on' - 'clinical_reviewed_version'
        - 'content_version') then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;

-- --- Version columns ---

-- content_version = the version whose save last changed the content; a
-- save that changes nothing bumps version alone.
-- clinical_reviewed_version = the version the reviewer checked; null
-- with a review means unknown, which counts as out of date.
alter table cases
  add column content_version integer not null default 1,
  add column clinical_reviewed_version integer;

-- Which save last changed the content isn't recorded, so assume the
-- latest. A review dated after the day of the last change certainly
-- covers it; one from the same day can't be proven to, so it stays
-- unknown and is needed again before the next publish.
update cases
   set content_version = version,
       clinical_reviewed_version = case
         when clinical_reviewed_on
              > (content_changed_at at time zone 'utc')::date
         then version
       end;

alter table cases
  add constraint content_version_range check (
    content_version between 1 and version
  ),
  add constraint clinical_reviewed_version_range check (
    clinical_reviewed_version between 1 and version
  ),
  add constraint clinical_reviewed_version_has_review check (
    clinical_reviewed_version is null or clinical_reviewed_on is not null
  );

-- --- Enforcement ---

-- As before, plus: the reviewed version must be no older than the
-- content. The date rule stays, so a review can't be backdated to
-- before the content it claims to cover.
create or replace function cases_clinical_review() returns trigger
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
             old.clinical_reviewed_on
          or new.clinical_reviewed_version is distinct from
             old.clinical_reviewed_version) then
    if new.clinical_reviewed_on is null then
      raise exception 'a published case needs a clinical review'
        using errcode = 'check_violation';
    end if;
    if new.clinical_reviewed_version is null
       or new.clinical_reviewed_version < new.content_version
       or new.clinical_reviewed_on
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
