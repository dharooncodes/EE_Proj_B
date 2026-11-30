-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Two-step sign-in (M4). Lets the API ask whether an
--              account has a verified authenticator, without giving it
--              any access to the auth schema.

-- True when the account has at least one verified factor. An enrolment
-- that was started but never confirmed with a code does not count.
create function app_private.mfa_enrolled(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from auth.mfa_factors
     where user_id = uid
       and status = 'verified'
  )
$$;

revoke all on function app_private.mfa_enrolled(uuid)
  from public, anon, authenticated, service_role;
grant execute on function app_private.mfa_enrolled(uuid) to app_api;
