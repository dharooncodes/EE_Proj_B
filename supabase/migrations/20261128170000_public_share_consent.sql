-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Public-share consent (compliance H4): a university's
--              org admin must approve a case for the public library
--              before an internal admin can publish it there.

-- --- Consent columns ---

-- Who approved and when. by goes null if that account is deleted;
-- at stays, so a published case keeps its proof of consent.
alter table cases
  add column public_consent_by uuid references users (id)
    on delete set null,
  add column public_consent_at timestamptz,
  add constraint public_consent_has_time
    check (public_consent_by is null or public_consent_at is not null);

-- Deleting a user nulls public_consent_by through this foreign key
create index cases_public_consent_by_idx on cases (public_consent_by);

-- --- Enforcement ---

-- Consent covers the exact content that goes public, so it is cleared
-- whenever the case returns to draft or its visibility changes. A
-- university's public case can't become published without it (the
-- API checks too); internal-org cases need none. Update only: seed
-- data inserts published cases directly.
create function cases_public_consent() returns trigger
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
  if new.status = 'published' and old.status <> 'published'
     and new.visibility = 'public'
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

create trigger cases_public_consent
  before update on cases
  for each row execute function cases_public_consent();

revoke all on function cases_public_consent() from public;

-- --- Consent is not an edit ---

-- Giving consent, or losing the consenting account, keeps updated_at
-- like a lost author does (account deletion migration)
create or replace function cases_touch_updated_at() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at')
     is distinct from
     (to_jsonb(old) - 'created_by' - 'updated_at'
        - 'public_consent_by' - 'public_consent_at') then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;
