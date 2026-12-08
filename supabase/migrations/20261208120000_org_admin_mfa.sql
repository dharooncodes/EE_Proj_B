-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Two-step sign-in is now required for university admins
--              too (H20), so Supabase Auth can't remove their last
--              authenticator either. The trigger itself is unchanged.

-- As 20261207130000, with org_admin protected as well
create or replace function app_private.keep_admin_factor() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  user_role text;
begin
  -- Deleting the account cascades here after its row has gone
  if not exists (select 1 from auth.users where id = old.user_id) then
    return old;
  end if;
  -- Locked whatever the role: a removal waits for a promotion in
  -- progress (and the other way round), and two removals take turns
  select role::text into user_role from public.users
    where id = old.user_id for update;
  if user_role in ('admin', 'org_admin') and not exists (
    select 1 from auth.mfa_factors
     where user_id = old.user_id
       and status = 'verified'
       and id <> old.id
  ) then
    raise exception 'an admin needs an authenticator'
      using errcode = '42501';
  end if;
  return old;
end;
$$;

revoke all on function app_private.keep_admin_factor()
  from public, anon, authenticated, service_role;
