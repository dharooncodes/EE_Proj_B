-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Clinical disciplines lookup (the player's discipline
--              grid) replaces the free-text cases.category.

-- --- Disciplines ---

-- Lookup data every environment needs, so it lives here, not in
-- seed.sql. position = order on the discipline grid.
create table disciplines (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null unique,
  position integer not null unique check (position > 0)
);

insert into disciplines (slug, name, position) values
  ('internal-medicine', 'Internal Medicine', 1),
  ('family-medicine', 'Family Medicine', 2),
  ('cardiology', 'Cardiology', 3),
  ('neurology', 'Neurology', 4),
  ('oncology', 'Oncology', 5),
  ('gastroenterology', 'Gastroenterology', 6),
  ('pulmonology', 'Pulmonology', 7),
  ('emergency-medicine', 'Emergency Medicine', 8),
  ('endocrinology', 'Endocrinology', 9),
  ('rheumatology', 'Rheumatology', 10),
  ('nephrology', 'Nephrology', 11),
  ('hematology', 'Hematology', 12),
  ('infectious-disease', 'Infectious Disease', 13),
  ('immunology', 'Immunology', 14),
  ('dermatology', 'Dermatology', 15),
  ('psychiatry', 'Psychiatry', 16),
  ('pediatrics', 'Pediatrics', 17),
  ('geriatrics', 'Geriatrics', 18),
  ('ophthalmology', 'Ophthalmology', 19),
  ('otolaryngology', 'Otolaryngology', 20),
  ('urology', 'Urology', 21),
  ('orthopedics', 'Orthopedics', 22),
  ('general-surgery', 'General Surgery', 23),
  ('anesthesiology', 'Anesthesiology', 24),
  ('pathology', 'Pathology', 25),
  ('radiology', 'Radiology', 26),
  ('obstetrics-gynecology', 'Obstetrics & Gynecology', 27),
  ('intensive-care', 'Intensive Care', 28),
  ('physical-medicine-rehabilitation',
   'Physical Medicine & Rehabilitation', 29),
  ('medical-genetics', 'Medical Genetics', 30),
  ('nuclear-medicine', 'Nuclear Medicine', 31),
  ('plastic-surgery', 'Plastic Surgery', 32),
  ('neurosurgery', 'Neurosurgery', 33),
  ('vascular-surgery', 'Vascular Surgery', 34),
  ('thoracic-surgery', 'Thoracic Surgery', 35),
  ('preventive-medicine', 'Preventive Medicine', 36),
  ('sports-medicine', 'Sports Medicine', 37),
  ('pain-medicine', 'Pain Medicine', 38),
  ('palliative-care', 'Palliative Care', 39),
  ('sleep-medicine', 'Sleep Medicine', 40);

-- --- Cases point at a discipline ---

alter table cases
  add column discipline_id uuid references disciplines (id);

-- Map the prototype's free-text categories; anything else is left
-- null and fails the not-null below, so no case is silently guessed
update cases c
   set discipline_id = d.id
  from disciplines d
 where d.slug = case c.category
                  when 'General Medicine' then 'internal-medicine'
                  when 'Elderly Care' then 'geriatrics'
                end;

alter table cases
  alter column discipline_id set not null,
  drop column category;

create index cases_discipline_id_idx on cases (discipline_id);

-- --- Security (S9, S18) ---

-- Read-only for the API until authoring needs more (Phase 5); the
-- public roles get nothing (default privileges already revoke it)
grant select on disciplines to app_api;
alter table disciplines enable row level security;
create policy api_read on disciplines
  for select to app_api using (true);
