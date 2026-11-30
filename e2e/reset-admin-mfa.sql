-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Removes the seed admin's authenticators on the LOCAL
--              database, so the next browser run sets one up again.
--              Needed only if e2e/.auth/admin-totp was lost. Never
--              run against staging or production.

delete from auth.mfa_factors
 where user_id = (
   select id from users where email = 'admin@example.com'
 );
