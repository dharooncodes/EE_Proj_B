-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Gives the staging smoke player fresh attempts before a
--              smoke run (players get 3 attempts per case, ever).
--              Run by the staging deploy as a database owner with
--              psql -v smoke_email=... ; never against production.

-- Actions, notes, questions and submissions cascade from sessions
delete from player_sessions
 where user_id = (
   select id from users where email = :'smoke_email'
 );
