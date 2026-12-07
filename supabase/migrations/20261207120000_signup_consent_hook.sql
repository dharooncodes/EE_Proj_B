-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Sign-up consent hook (compliance H10): Supabase Auth
--              refuses to create an account whose sign-up does not
--              declare the terms and the minimum age.

-- Runs before Auth creates a user ([auth.hook.before_user_created] in
-- config.toml), so calling /auth/v1/signup directly can't leave an
-- account behind without consent. It checks what the caller declared,
-- not that a box was ticked. The terms version only has to be there:
-- POST /me checks it is the current one before making a profile. 16 is
-- the age the sign-up form shows (POST /me also checks the API's own
-- MIN_AGE); raising the form's age means raising it here. Providers
-- other than email send none of these fields, so adding one means
-- changing this function.
create function app_private.before_user_created(event jsonb)
returns jsonb
language plpgsql set search_path = '' as $$
declare
  meta jsonb := event -> 'user' -> 'user_metadata';
  age jsonb := meta -> 'age_confirmed';
  version jsonb := meta -> 'terms_version';
  allowed boolean := false;
begin
  -- Types are checked first so a bad value is refused, not a cast error
  if meta -> 'accepted_terms' = 'true'::jsonb
     and jsonb_typeof(age) = 'number'
     and jsonb_typeof(version) = 'string' then
    allowed := age::numeric >= 16
      and length(btrim(version #>> '{}')) between 1 and 40;
  end if;
  if allowed then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 400,
    'message', 'Accept the terms and confirm your age to sign up'
  ));
end;
$$;

-- Only Supabase Auth runs it
revoke all on function app_private.before_user_created(jsonb)
  from public, anon, authenticated, service_role;
grant usage on schema app_private to supabase_auth_admin;
grant execute on function app_private.before_user_created(jsonb)
  to supabase_auth_admin;
