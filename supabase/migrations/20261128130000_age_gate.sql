-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Sign-up age gate (compliance C2): when the user
--              confirmed they meet the minimum age, and which minimum
--              they were shown. No date of birth is stored.

-- --- Age confirmation ---

-- Both null for accounts made before the gate; set together after it
alter table users
  add column age_confirmed_at timestamptz,
  add column confirmed_min_age smallint
    check (confirmed_min_age between 13 and 120),
  add constraint users_age_confirmed_together
    check ((age_confirmed_at is null) = (confirmed_min_age is null));

-- Written once, by POST /me when the profile is created; the API never
-- updates these columns (no column grant)
