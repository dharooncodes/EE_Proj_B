-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Close the race in purge_orphan_auth_users (M20): lock the
--              orphan rows, re-check for a profile when deleting, and
--              clear audit entries only for accounts actually deleted.

create or replace function app_private.purge_orphan_auth_users(
  max_rows integer
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  doomed uuid[];
  gone uuid[];
begin
  -- Row locks make a profile insert (FOR KEY SHARE through the foreign
  -- key) wait; a sign-up already in progress is skipped this run
  select coalesce(array_agg(id), '{}') into doomed
    from (
      select a.id from auth.users a
       where a.created_at < now() - make_interval(days => (
               select orphan_days from public.retention_policy))
         and not exists (select 1 from public.users u where u.id = a.id)
       order by a.created_at
       limit least(greatest(max_rows, 0), 500)
       for update of a skip locked
    ) as picked;
  -- A new statement, so it sees any profile committed since the pick
  with removed as (
    delete from auth.users a
     where a.id = any(doomed)
       and not exists (select 1 from public.users u where u.id = a.id)
    returning a.id
  )
  select coalesce(array_agg(id), '{}') into gone from removed;
  delete from auth.audit_log_entries
   where payload ->> 'actor_id' = any(gone::text[])
      or payload -> 'traits' ->> 'user_id' = any(gone::text[]);
  return cardinality(gone);
end;
$$;
