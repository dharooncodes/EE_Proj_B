-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Re-accepting the terms (compliance L1): a history of
--              every acceptance, and the one way to accept again.

-- --- History ---

-- One row per acceptance, written only by the trigger below. Version
-- and age are null on rows copied from accounts made before they were
-- recorded (C1, C2). Deleted with the account.
create table terms_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  terms_version text
    check (length(btrim(terms_version)) between 1 and 40),
  confirmed_min_age smallint
    check (confirmed_min_age between 13 and 120),
  accepted_at timestamptz not null
);

-- The export and the account deletion cascade look up a user's rows
create index terms_acceptances_user_idx
  on terms_acceptances (user_id, accepted_at);

-- Every existing acceptance becomes the first history row
insert into terms_acceptances (
  user_id, terms_version, confirmed_min_age, accepted_at
)
select id, terms_version, confirmed_min_age, accepted_terms_at
  from users;

-- Copy an acceptance into the history whenever a profile is created
-- or accepts again. Definer: the API can't write the table itself.
create function app_private.record_terms_acceptance() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.terms_acceptances (
    user_id, terms_version, confirmed_min_age, accepted_at
  ) values (
    new.id, new.terms_version, new.confirmed_min_age, new.accepted_terms_at
  );
  return null;
end;
$$;

revoke all on function app_private.record_terms_acceptance()
  from public, anon, authenticated, service_role;

create trigger users_record_terms_acceptance
  after insert on users
  for each row execute function app_private.record_terms_acceptance();

create trigger users_record_terms_reacceptance
  after update of accepted_terms_at on users
  for each row
  when (new.accepted_terms_at is distinct from old.accepted_terms_at)
  execute function app_private.record_terms_acceptance();

-- --- Accepting again ---

-- Record that target accepted version and confirmed min_age, now. The
-- API keeps its no-update rule on these columns (C1, C2); this is the
-- only way to change them. Missing version or age: 22004. Unknown
-- user: DU008.
create function app_private.accept_terms(
  target uuid, version text, min_age smallint
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if version is null or min_age is null then
    raise exception 'version and age are required' using errcode = '22004';
  end if;
  update public.users
     set accepted_terms_at = now(),
         terms_version = version,
         age_confirmed_at = now(),
         confirmed_min_age = min_age
   where id = target;
  if not found then
    raise exception 'no such user' using errcode = 'DU008';
  end if;
end;
$$;

revoke all on function app_private.accept_terms(uuid, text, smallint)
  from public, anon, authenticated, service_role;
grant execute on function app_private.accept_terms(uuid, text, smallint)
  to app_api;

-- --- Access ---

-- Read-only for the API (the export); public roles get nothing, and
-- service_role loses Supabase's default grants (only the trigger
-- writes)
alter table terms_acceptances enable row level security;
revoke all on terms_acceptances from service_role;
grant select on terms_acceptances to app_api;
create policy api_read on terms_acceptances
  for select to app_api using (true);
