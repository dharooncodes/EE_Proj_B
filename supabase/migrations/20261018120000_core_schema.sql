-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Core schema — organisations, users, case content and
--              player progress, with integrity enforced by the database.

-- --- Enums ---

create type org_type as enum ('internal', 'university');
create type user_role as enum ('admin', 'author', 'player');
create type case_status as enum ('draft', 'in_review', 'published');
create type case_visibility as enum ('public', 'org');
create type case_difficulty as enum ('easy', 'medium', 'hard');
create type action_kind as enum ('investigation', 'consult');
create type event_source as enum ('patient', 'nurse', 'doctor');
create type session_status as enum ('in_progress', 'submitted');
create type confidence_level as enum (
  'unsure', 'reasonably_confident', 'certain'
);

-- --- Shared helpers ---

-- Keep updated_at current on every UPDATE
create function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- --- Organisations & users ---

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(name) between 1 and 200),
  type org_type not null,
  created_at timestamptz not null default now()
);

-- One row per Supabase Auth user; created on first login (Phase 3)
create table users (
  id uuid primary key references auth.users (id) on delete cascade,
  organization_id uuid references organizations (id) on delete restrict,
  role user_role not null default 'player',
  accepted_terms_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- Authors and admins act for an organisation; players may have none
  constraint staff_have_org
    check (role = 'player' or organization_id is not null)
);

create index users_organization_id_idx on users (organization_id);

-- --- Case content ---

-- Shared answer options, e.g. "Adverse Drug Reaction"
create table hypothesis_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null unique
);

create table cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null
    references organizations (id) on delete restrict,
  created_by uuid references users (id) on delete set null,
  title text not null check (length(title) between 1 and 200),
  summary text not null,
  -- Clinical area shown to players; must not give away the answer
  category text not null,
  difficulty case_difficulty not null default 'medium',
  status case_status not null default 'draft',
  -- Least exposure by default: authors opt in to the public library
  visibility case_visibility not null default 'org',
  starting_moves integer not null default 10 check (starting_moves > 0),
  correct_category_id uuid references hypothesis_categories (id),
  patient_name text not null,
  patient_age integer not null check (patient_age between 0 and 130),
  patient_sex text not null,
  patient_occupation text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A live case must have an answer to score against (S12)
  constraint published_has_answer
    check (status <> 'published' or correct_category_id is not null)
);

create index cases_organization_id_idx on cases (organization_id);
create index cases_status_visibility_idx on cases (status, visibility);

create trigger cases_set_updated_at
  before update on cases
  for each row execute function set_updated_at();

-- Visible from the start: presenting complaint, medical history, etc.
create table patient_history (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  section text not null,
  body text not null,
  position integer not null,
  unique (case_id, position)
);

create table vital_signs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  label text not null,
  value text not null,
  unit text,
  position integer not null,
  unique (case_id, position)
);

-- The Patient Story feed; story_day 1 = day of admission
create table timeline_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  source event_source not null,
  story_day integer not null,
  story_time time,
  body text not null
);

create index timeline_events_case_id_idx
  on timeline_events (case_id, story_day, story_time);

-- What a move buys; the result stays hidden until the move is spent
create table investigation_actions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  kind action_kind not null default 'investigation',
  label text not null,
  cost integer not null check (cost > 0),
  result_title text not null,
  result_body text not null,
  result_medical_detail text,
  position integer not null,
  unique (case_id, position),
  unique (case_id, label),
  -- Target for composite FKs that keep child rows inside one case
  unique (case_id, id)
);

create table symptoms (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  name text not null,
  is_key_symptom boolean not null default false,
  -- null = known from the start; otherwise unlocked by this action
  revealed_by_action_id uuid,
  unique (case_id, name),
  foreign key (case_id, revealed_by_action_id)
    references investigation_actions (case_id, id) on delete cascade
);

-- --- Player progress ---

create table player_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users (id) on delete cascade,
  case_id uuid not null references cases (id) on delete restrict,
  status session_status not null default 'in_progress',
  moves_remaining integer not null check (moves_remaining >= 0),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint completed_iff_submitted
    check ((status = 'submitted') = (completed_at is not null)),
  unique (id, case_id)
);

-- One attempt in progress per player per case (Save & Exit resumes it)
create unique index player_sessions_one_active_idx
  on player_sessions (user_id, case_id)
  where status = 'in_progress';

-- Append-only move log; also the audit trail of what a player did
create table session_actions (
  session_id uuid not null,
  case_id uuid not null,
  investigation_action_id uuid not null,
  spent_at timestamptz not null default now(),
  -- An action can only be taken once per attempt
  primary key (session_id, investigation_action_id),
  -- The action must belong to the same case as the session
  foreign key (session_id, case_id)
    references player_sessions (id, case_id) on delete cascade,
  foreign key (case_id, investigation_action_id)
    references investigation_actions (case_id, id)
);

create table session_notes (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references player_sessions (id) on delete cascade,
  body text not null check (length(body) between 1 and 5000),
  created_at timestamptz not null default now()
);

create index session_notes_session_id_idx on session_notes (session_id);

-- One per attempt — the primary key blocks double submission (S11)
create table submissions (
  session_id uuid primary key
    references player_sessions (id) on delete cascade,
  hypothesis_category_id uuid not null
    references hypothesis_categories (id),
  confidence_level confidence_level not null,
  is_correct boolean not null,
  score_delta integer not null,
  submitted_at timestamptz not null default now()
);
