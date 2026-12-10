-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Raise the sign-up hook's age floor from 16 to 18
--              (compliance H9, decision D-A).

-- Same function as 20261207120000_signup_consent_hook.sql with the
-- floor at 18. create or replace keeps the existing grants. 18 is the
-- age the sign-up form shows (POST /me also checks the API's own
-- MIN_AGE); raising the form's age means raising it here.
create or replace function app_private.before_user_created(event jsonb)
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
    allowed := age::numeric >= 18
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
