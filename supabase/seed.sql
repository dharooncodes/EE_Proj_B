-- Author:      Wajid Ali Saleem Chaudhry
-- Description: LOCAL DEVELOPMENT seed data — runs after migrations on
--              `npx supabase db reset`. Never run against production.

-- --- API login role (local only) ---

-- The Express API connects as api_server, a member of app_api (S18).
-- Production creates its own login user by hand with a real password.
do $$
begin
  if not exists (select from pg_roles where rolname = 'api_server') then
    create role api_server login password 'api-local-dev'; -- gitleaks:allow
  end if;
end;
$$;
grant app_api to api_server;

-- The retention job connects as `retention`, a member of
-- retention_job only (S21). Production creates its own by hand too.
do $$
begin
  if not exists (select from pg_roles where rolname = 'retention') then
    create role retention login password 'job-local-dev'; -- gitleaks:allow
  end if;
end;
$$;
grant retention_job to retention;

-- --- Organisations ---

insert into organizations (id, name, type) values
  ('00000000-0000-4000-8000-000000000001', 'Diagnosis Unknown',
   'internal'),
  ('00000000-0000-4000-8000-000000000002',
   'Northfield University Medical School', 'university'),
  -- A second university, so "org A can't see org B" has an org B
  ('00000000-0000-4000-8000-000000000003',
   'Southbank University School of Medicine', 'university');

-- Join codes players type in (shown as NRTH-FD26 / STHB-NK27)
update organizations set join_code = 'NRTHFD26'
 where id = '00000000-0000-4000-8000-000000000002';
update organizations set join_code = 'STHBNK27'
 where id = '00000000-0000-4000-8000-000000000003';

-- --- Accounts ---

-- Supabase Auth users, all with the local password diagnosis-local
-- (S1: 8+ characters) and email already confirmed so they can log in
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change, email_change_token_current,
  phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated',
  'authenticated', u.email,
  extensions.crypt('diagnosis-local', extensions.gen_salt('bf')),
  now(), '{"provider": "email", "providers": ["email"]}', '{}',
  now(), now(), '', '', '', '', '', '', '', ''
from (values
  ('11111111-1111-4111-8111-000000000001'::uuid, 'admin@example.com'),
  ('11111111-1111-4111-8111-000000000002'::uuid, 'author@example.com'),
  ('11111111-1111-4111-8111-000000000003'::uuid, 'player@example.com'),
  ('11111111-1111-4111-8111-000000000004'::uuid, 'student@example.com'),
  ('11111111-1111-4111-8111-000000000005'::uuid, 'orgadmin@example.com'),
  ('11111111-1111-4111-8111-000000000006'::uuid,
   'southbank-author@example.com')
) as u (id, email);

-- Each email login also needs an identity row
insert into auth.identities (
  id, user_id, provider_id, provider, identity_data,
  last_sign_in_at, created_at, updated_at
)
select
  gen_random_uuid(), u.id, u.id::text, 'email',
  jsonb_build_object(
    'sub', u.id::text, 'email', u.email, 'email_verified', true
  ),
  now(), now(), now()
from auth.users u
where u.id::text like '11111111-1111-4111-8111-%';

-- Our profile rows: role and organisation (BUILD_PLAN §6); email is
-- the login's, as the API copies it from the token. The terms version
-- must match TERMS_VERSION (server/app/domain/terms.py), or every seed
-- account is asked to accept again (L1); a server test checks it.
insert into users (
  id, organization_id, role, display_name, email, accepted_terms_at,
  terms_version, age_confirmed_at, confirmed_min_age
)
select p.id, p.organization_id, p.role::user_role, p.display_name,
       a.email, now(), '2026-12-04-draft', now(), 16
from (values
  ('11111111-1111-4111-8111-000000000001'::uuid,
   '00000000-0000-4000-8000-000000000001'::uuid, 'admin', 'Dev Admin'),
  ('11111111-1111-4111-8111-000000000002'::uuid,
   '00000000-0000-4000-8000-000000000002'::uuid, 'author',
   'Dr. Hannah Abbott'),
  ('11111111-1111-4111-8111-000000000003'::uuid, null, 'player', null),
  ('11111111-1111-4111-8111-000000000004'::uuid,
   '00000000-0000-4000-8000-000000000002'::uuid, 'player',
   'Omar Al-Khalifa'),
  ('11111111-1111-4111-8111-000000000005'::uuid,
   '00000000-0000-4000-8000-000000000002'::uuid, 'org_admin',
   'Prof. Ruth Okafor'),
  ('11111111-1111-4111-8111-000000000006'::uuid,
   '00000000-0000-4000-8000-000000000003'::uuid, 'author',
   'Dr. Samuel Reyes')
) as p (id, organization_id, role, display_name)
join auth.users a on a.id = p.id;

-- --- Hypothesis categories ---

insert into hypothesis_categories (slug, name) values
  ('adverse-drug-reaction', 'Adverse Drug Reaction'),
  ('drug-interaction', 'Drug Interaction'),
  ('cardiovascular', 'Cardiovascular'),
  ('endocrine', 'Endocrine'),
  ('infection', 'Infection'),
  ('iatrogenic-error', 'Iatrogenic Error'),
  ('neurological', 'Neurological'),
  ('toxic-exposure', 'Toxic Exposure');

-- --- Case 1: public library (from the homepage.html prototype) ---

-- TODO: correct answer and medical details need clinical sign-off
--       before this case goes beyond local development (S12)
insert into cases (
  id, organization_id, created_by, title, summary, discipline_id,
  difficulty, status, visibility, starting_moves, correct_category_id,
  patient_name, patient_age, patient_sex, patient_occupation
) values (
  '22222222-2222-4222-8222-000000000001',
  '00000000-0000-4000-8000-000000000001',
  '11111111-1111-4111-8111-000000000001',
  'The Man Who Couldn''t Stop Coughing',
  'Mr. Hargreaves, 67, was admitted this morning after his wife called '
    || '999. He''s been complaining of fatigue, occasional confusion, '
    || 'and a cough that won''t quit — but insists he''s "perfectly '
    || 'fine." Started two new medications six weeks ago after a GP '
    || 'visit. Previous doctors have dismissed his symptoms as anxiety.',
  (select id from disciplines where slug = 'internal-medicine'),
  'medium', 'published', 'public', 10,
  (select id from hypothesis_categories
    where slug = 'adverse-drug-reaction'),
  'George Hargreaves', 67, 'Male', 'Retired teacher'
);

insert into patient_history (case_id, section, body, position) values
  ('22222222-2222-4222-8222-000000000001', 'Presenting complaint',
   '"Persistent dry cough, fatigue, occasional dizziness. Wife says '
     || 'he''s been ''slower than usual'' for weeks."', 1),
  ('22222222-2222-4222-8222-000000000001', 'Medical history',
   'Hypertension (10 years). Type 2 diabetes. No known allergies on '
     || 'record.', 2),
  ('22222222-2222-4222-8222-000000000001', 'Recent history',
   'GP visit 6 weeks ago. Two new medications started — names unknown '
     || 'to patient. "Little white one and a yellow one."', 3),
  ('22222222-2222-4222-8222-000000000001', 'Social history',
   'Retired. Lives with wife. Non-smoker. Occasional alcohol. No '
     || 'recent travel.', 4);

insert into vital_signs (case_id, label, value, unit, position) values
  ('22222222-2222-4222-8222-000000000001', 'Heart rate', '48', 'bpm', 1),
  ('22222222-2222-4222-8222-000000000001', 'Blood pressure', '142/88',
   'mmHg', 2),
  ('22222222-2222-4222-8222-000000000001', 'Temperature', '36.2', '°C',
   3),
  ('22222222-2222-4222-8222-000000000001', 'SpO₂', '97', '%', 4);

insert into timeline_events (
  case_id, source, story_day, story_time, body
) values
  ('22222222-2222-4222-8222-000000000001', 'nurse', 1, '07:40',
   'Admitted by ambulance after his wife called 999. Alert, reports '
     || 'fatigue and a persistent dry cough.'),
  ('22222222-2222-4222-8222-000000000001', 'patient', 1, '07:55',
   '"Honestly, I''m perfectly fine. It''s just this cough — and I''m '
     || 'a bit tired."'),
  ('22222222-2222-4222-8222-000000000001', 'nurse', 1, '08:10',
   'Wife''s account: "He keeps forgetting things. And that cough — it '
     || 'started exactly when the new tablets did. Nobody would listen '
     || 'to me."'),
  ('22222222-2222-4222-8222-000000000001', 'doctor', 1, '08:30',
   'Initial review. HR 48, BP 142/88. Previous presentations put down '
     || 'to anxiety. Two medications started 6 weeks ago; names not '
     || 'known.');

insert into investigation_actions (
  id, case_id, kind, label, cost, result_title, result_body,
  result_medical_detail, position
) values
  ('33333333-3333-4333-8333-000000000001',
   '22222222-2222-4222-8222-000000000001', 'investigation',
   'Review blood results', 1, 'Electrolyte imbalance noted',
   'Potassium 5.9 mmol/L — mildly elevated. Creatinine 118 μmol/L — '
     || 'slightly raised. Blood glucose within normal range.',
   'Hyperkalaemia with mild renal impairment. Consistent with ACE '
     || 'inhibitor or potassium-sparing diuretic use. Glucose '
     || 'unremarkable.', 1),
  ('33333333-3333-4333-8333-000000000002',
   '22222222-2222-4222-8222-000000000001', 'investigation',
   'Check drug chart', 1, 'Two new medications identified',
   'Started 6 weeks ago: a blood pressure tablet and a heart rate '
     || 'tablet. Patient unsure of names — wife recalls "one beginning '
     || 'with R and one beginning with B."',
   'Ramipril 5mg OD (ACE inhibitor) + Bisoprolol 2.5mg OD '
     || '(beta-blocker). Both initiated same day at GP review. No '
     || 'documented indication for rate control.', 2),
  ('33333333-3333-4333-8333-000000000003',
   '22222222-2222-4222-8222-000000000001', 'investigation',
   'ECG report', 1, 'Abnormal cardiac rhythm',
   'Bradycardia noted — heart rate 48bpm. Otherwise no acute '
     || 'ischaemic changes.',
   'Sinus bradycardia, rate 48. Normal PR interval. No ST-segment '
     || 'changes.', 3),
  ('33333333-3333-4333-8333-000000000004',
   '22222222-2222-4222-8222-000000000001', 'investigation',
   'Interview patient', 1, 'Patient describes symptoms in detail',
   '"The cough came out of nowhere — it''s this dry, tickly thing. And '
     || 'I feel tired all the time. My heart feels like it''s going '
     || 'slowly, if that makes sense. The tablets were for my blood '
     || 'pressure apparently."',
   null, 4),
  ('33333333-3333-4333-8333-000000000005',
   '22222222-2222-4222-8222-000000000001', 'investigation',
   'Request GP notes', 1, 'GP initiated dual therapy 6 weeks ago',
   'Blood pressure was poorly controlled at 168/96. GP started two new '
     || 'medications. Follow-up not yet scheduled. No allergy '
     || 'documentation updated.',
   'Ramipril + Bisoprolol initiated simultaneously — unusual '
     || 'combination for first-line hypertension. No documented renal '
     || 'function check prior to ACE inhibitor initiation.', 5),
  ('33333333-3333-4333-8333-000000000006',
   '22222222-2222-4222-8222-000000000001', 'consult',
   'Consult Dr. Nadia Chen', 0, 'Senior consultant''s view',
   '"His wife noticed the cough started exactly when the new tablets '
     || 'did. That''s not a coincidence — that''s a timeline. And a '
     || 'bradycardia of 48 with two new cardiac medications? I''d be '
     || 'asking what those tablets actually are before I looked '
     || 'anywhere else."',
   null, 6);

insert into symptoms (
  case_id, name, is_key_symptom, revealed_by_action_id
) values
  ('22222222-2222-4222-8222-000000000001', 'Dry cough', true, null),
  ('22222222-2222-4222-8222-000000000001', 'Fatigue', true, null),
  ('22222222-2222-4222-8222-000000000001', 'Intermittent confusion',
   false, null),
  ('22222222-2222-4222-8222-000000000001', 'Dizziness', false, null),
  ('22222222-2222-4222-8222-000000000001', 'Bradycardia (HR 48)', true,
   '33333333-3333-4333-8333-000000000003'),
  ('22222222-2222-4222-8222-000000000001', 'Raised potassium', false,
   '33333333-3333-4333-8333-000000000001');

-- --- Case 2: org-only (Northfield students only) ---

-- TODO: needs clinical sign-off before use beyond local development
insert into cases (
  id, organization_id, created_by, title, summary, discipline_id,
  difficulty, status, visibility, starting_moves, correct_category_id,
  patient_name, patient_age, patient_sex, patient_occupation
) values (
  '22222222-2222-4222-8222-000000000002',
  '00000000-0000-4000-8000-000000000002',
  '11111111-1111-4111-8111-000000000002',
  'The Quiet Afternoon',
  'Mrs. Ellis, 84, was sent in from her care home after staff noticed '
    || 'she had become suddenly confused and agitated since yesterday. '
    || 'She is usually chatty and independent with meals, but today she '
    || 'barely recognises her daughter.',
  (select id from disciplines where slug = 'geriatrics'),
  'easy', 'published', 'org', 10,
  (select id from hypothesis_categories where slug = 'infection'),
  'Margaret Ellis', 84, 'Female', 'Retired seamstress'
);

insert into patient_history (case_id, section, body, position) values
  ('22222222-2222-4222-8222-000000000002', 'Presenting complaint',
   'Acute confusion and agitation over 24 hours. Eating and drinking '
     || 'less than usual.', 1),
  ('22222222-2222-4222-8222-000000000002', 'Medical history',
   'Hypertension. Osteoarthritis. Two urinary tract infections last '
     || 'year. Allergic to trimethoprim.', 2),
  ('22222222-2222-4222-8222-000000000002', 'Social history',
   'Care home resident for two years. Walks with a frame. Normally '
     || 'orientated and sociable.', 3);

insert into vital_signs (case_id, label, value, unit, position) values
  ('22222222-2222-4222-8222-000000000002', 'Heart rate', '104', 'bpm',
   1),
  ('22222222-2222-4222-8222-000000000002', 'Blood pressure', '118/70',
   'mmHg', 2),
  ('22222222-2222-4222-8222-000000000002', 'Temperature', '38.1', '°C',
   3),
  ('22222222-2222-4222-8222-000000000002', 'SpO₂', '95', '%', 4);

insert into timeline_events (
  case_id, source, story_day, story_time, body
) values
  ('22222222-2222-4222-8222-000000000002', 'nurse', 1, '13:20',
   'Arrived from care home. Restless, pulling at her blanket, not '
     || 'following conversation.'),
  ('22222222-2222-4222-8222-000000000002', 'patient', 1, '13:35',
   '"Where''s my sewing? I need to get home before the bus."'),
  ('22222222-2222-4222-8222-000000000002', 'doctor', 1, '14:00',
   'Febrile and tachycardic. No focal neurology. Chest sounds clear on '
     || 'auscultation.');

insert into investigation_actions (
  id, case_id, kind, label, cost, result_title, result_body,
  result_medical_detail, position
) values
  ('33333333-3333-4333-8333-000000000011',
   '22222222-2222-4222-8222-000000000002', 'investigation',
   'Urine dipstick', 1, 'Dipstick strongly positive',
   'Nitrites positive. Leukocytes +++. Cloudy, strong-smelling sample.',
   'Findings support a urinary tract infection; send for culture.', 1),
  ('33333333-3333-4333-8333-000000000012',
   '22222222-2222-4222-8222-000000000002', 'investigation',
   'Review blood results', 1, 'Raised inflammatory markers',
   'White cell count 15.2. CRP 96. Kidney function slightly reduced.',
   'Neutrophilia with raised CRP — systemic inflammatory response.', 2),
  ('33333333-3333-4333-8333-000000000013',
   '22222222-2222-4222-8222-000000000002', 'investigation',
   'Medication review', 1, 'No recent medication changes',
   'Amlodipine and paracetamol, unchanged for over a year.',
   null, 3),
  ('33333333-3333-4333-8333-000000000014',
   '22222222-2222-4222-8222-000000000002', 'investigation',
   'Chest X-ray', 1, 'Lungs clear',
   'No consolidation, effusion or collapse.',
   null, 4);

insert into symptoms (
  case_id, name, is_key_symptom, revealed_by_action_id
) values
  ('22222222-2222-4222-8222-000000000002', 'Acute confusion', true,
   null),
  ('22222222-2222-4222-8222-000000000002', 'Fever (38.1 °C)', true,
   null),
  ('22222222-2222-4222-8222-000000000002', 'Reduced oral intake', false,
   null),
  ('22222222-2222-4222-8222-000000000002', 'Positive urine dipstick',
   true, '33333333-3333-4333-8333-000000000011');
