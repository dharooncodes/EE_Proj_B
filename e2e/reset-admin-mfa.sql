-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Removes the seed admin's and org admin's authenticators
--              on the LOCAL database, so the next browser run sets them
--              up again. Needed only if a key in e2e/.auth/ was lost.
--              Never run against staging or production.

delete from auth.mfa_factors
 where user_id in (
   select id from users
    where email in ('admin@example.com', 'orgadmin@example.com')
 );
