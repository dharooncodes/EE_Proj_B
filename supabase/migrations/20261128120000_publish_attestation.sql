-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Publish attestation (compliance C3): whoever submits a
--              case for review or publishes it must confirm it holds
--              no identifiable patient information, recorded on the
--              status-change audit row.

-- --- Attestation column ---

-- Rows from before this migration stay false: nobody was asked then
alter table case_status_changes
  add column attested_no_phi boolean not null default false;

-- --- Enforcement ---

-- New rows into review or published must carry the attestation (the
-- API checks too). Insert only: the account-deletion functions update
-- old rows to null their actor, and those rows predate the check.
create function status_change_attested() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.to_status in ('in_review', 'published')
     and not new.attested_no_phi then
    raise exception 'confirm the case has no patient information'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger case_status_changes_attested
  before insert on case_status_changes
  for each row execute function status_change_attested();
