-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Which version of the terms and privacy notice each user
--              accepted (compliance C1), next to accepted_terms_at.

-- --- Terms version ---

-- Null for accounts made before versions were recorded. Written once
-- by POST /me; the API has no update grant on it (L1 will add the
-- re-accept flow)
alter table users
  add column terms_version text
    check (length(btrim(terms_version)) between 1 and 40);
