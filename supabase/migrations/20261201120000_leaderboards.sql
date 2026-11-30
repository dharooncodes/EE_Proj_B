-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Leaderboards (compliance M1): each university's on/off
--              switch (off by default), a generated nickname and an
--              opt-in per player, and the audited function that turns
--              a university's board on or off.

-- --- Per-university switch ---

-- app_api has no update grant on this column (the retention migration
-- grants organizations column by column), so it changes only through
-- set_org_leaderboard. The internal organisation never has a board.
alter table organizations
  add column leaderboard_enabled boolean not null default false,
  add constraint internal_has_no_leaderboard
    check (type = 'university' or not leaderboard_enabled);

-- --- Nickname and opt-in ---

-- Written only by the API from its own word lists (decision 36), so
-- the format check refuses anything resembling free text. A player is
-- listed while leaderboard_opt_in_at is set; the time records consent.
alter table users
  add column leaderboard_nickname text
    constraint leaderboard_nickname_format
      check (leaderboard_nickname ~ '^[A-Z][a-z]+ [A-Z][a-z]+ [1-9]\d{2}$'),
  add column leaderboard_opt_in_at timestamptz,
  add constraint leaderboard_listing_needs_nickname
    check (
      leaderboard_opt_in_at is null or leaderboard_nickname is not null
    ),
  add constraint leaderboard_only_players_listed
    check (leaderboard_opt_in_at is null or role = 'player');

create unique index users_leaderboard_nickname_key
  on users (lower(leaderboard_nickname));

grant update (leaderboard_nickname, leaderboard_opt_in_at)
  on users to app_api;

-- Consent was to be shown to one audience as a player, so a change of
-- organisation or role ends it (decision 40); a player promoted and
-- later demoted must opt in again. A move also drops the nickname, so
-- nobody on the old board can recognise them on the new one.
create function clear_leaderboard_opt_in()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.leaderboard_opt_in_at := null;
  if old.organization_id is distinct from new.organization_id then
    new.leaderboard_nickname := null;
  end if;
  return new;
end;
$$;

revoke all on function clear_leaderboard_opt_in()
  from public, anon, authenticated, service_role;

create trigger users_move_unlists
  before update of organization_id, role on users
  for each row
  when (
    old.organization_id is distinct from new.organization_id
    or old.role is distinct from new.role
  )
  execute function clear_leaderboard_opt_in();

-- The last-30-days board filters on when answers were submitted
create index submissions_submitted_at_idx on submissions (submitted_at);

-- --- Turning a board on or off ---

-- The university's own org admin decides (decision 38). Refuses an
-- unknown org (DU003), the internal org (DU002) and a caller who is not
-- that org's admin (DU004). A no-op change does nothing.
create function app_private.set_org_leaderboard(
  target uuid, actor uuid, enabled boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  org public.organizations;
begin
  select * into org from public.organizations
   where id = target for no key update;
  if not found then
    raise exception 'no such organisation' using errcode = 'DU003';
  end if;
  if org.type <> 'university' then
    raise exception 'the internal organisation has no leaderboard'
      using errcode = 'DU002';
  end if;
  if not exists (
    select 1 from public.users
     where id = actor and role = 'org_admin' and organization_id = target
  ) then
    raise exception 'this organisation''s admins only'
      using errcode = 'DU004';
  end if;
  if org.leaderboard_enabled = enabled then
    return;
  end if;

  update public.organizations
     set leaderboard_enabled = enabled
   where id = target;

  insert into public.audit_events (
    actor_id, action, target_type, target_id, organization_id, summary
  ) values (
    actor, 'org.leaderboard_change', 'organization', target, target,
    jsonb_build_object('from', org.leaderboard_enabled, 'to', enabled)
  );
end;
$$;

revoke all on function
  app_private.set_org_leaderboard(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function
  app_private.set_org_leaderboard(uuid, uuid, boolean)
  to app_api;
