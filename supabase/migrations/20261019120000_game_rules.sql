-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Phase 2 game rules — points pool, retries, free hints,
--              ARIA questions, university admins and the case status
--              audit trail (S12). Logic lives in server/src/domain.

-- --- Enums ---

-- University admin: reviews and publishes their own org's cases
alter type user_role add value 'org_admin';
-- The attempt's points pool reached 0 before a diagnosis
alter type session_status add value 'failed';

-- New values cannot be used in the same transaction they are added
-- in, so nothing below names 'org_admin' or 'failed' directly.

-- --- Cases & actions ---

-- Free consultant hints per attempt (prototype: Dr. Nadia Chen)
alter table cases
  add column hint_limit smallint not null default 1
    check (hint_limit between 1 and 2);

-- Hints (consult) are free; investigations cost 1 or 2 moves
alter table investigation_actions
  drop constraint investigation_actions_cost_check;
alter table investigation_actions
  add constraint action_cost_by_kind check (
    (kind = 'consult' and cost = 0)
    or (kind = 'investigation' and cost between 1 and 2)
  );

-- --- Attempts & points pool ---

alter table player_sessions
  -- 1st try, then two retries; a confident miss can skip one
  add column attempt smallint not null default 1
    check (attempt between 1 and 3),
  -- No defaults: the API computes these (S10)
  add column starting_points integer not null
    check (starting_points > 0),
  add column points_remaining integer not null,
  -- Set when the player gives up and views the answer
  add column revealed_at timestamptz,
  add constraint points_within_pool
    check (points_remaining between 0 and starting_points),
  add constraint reveal_after_end
    check (revealed_at is null or status <> 'in_progress'),
  add constraint one_row_per_attempt unique (user_id, case_id, attempt);

-- Submitted or failed attempts both end, so both need completed_at
alter table player_sessions drop constraint completed_iff_submitted;
alter table player_sessions
  add constraint completed_iff_ended
    check ((status <> 'in_progress') = (completed_at is not null));

-- --- ARIA questions (append-only) ---

-- Repeatable, so they cannot share session_actions' one-per-action key
create table session_questions (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references player_sessions (id) on delete cascade,
  body text not null check (length(body) between 1 and 500),
  asked_at timestamptz not null default now()
);

create index session_questions_session_id_idx
  on session_questions (session_id);

-- --- Case status audit (S12, append-only) ---

create table case_status_changes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases (id) on delete cascade,
  from_status case_status not null,
  to_status case_status not null,
  changed_by uuid references users (id) on delete set null,
  changed_at timestamptz not null default now(),
  check (from_status <> to_status)
);

create index case_status_changes_case_id_idx
  on case_status_changes (case_id, changed_at);

-- --- Security for the new tables (S9, S18) ---

grant select, insert on session_questions, case_status_changes
  to app_api;

alter table session_questions enable row level security;
alter table case_status_changes enable row level security;

create policy api_read on session_questions
  for select to app_api using (true);
create policy api_insert on session_questions
  for insert to app_api with check (true);
create policy api_read on case_status_changes
  for select to app_api using (true);
create policy api_insert on case_status_changes
  for insert to app_api with check (true);

-- --- player_stats over ended attempts ---

-- A failed attempt has no submission but still breaks the streak, so
-- the view now starts from sessions. Completed = solved or revealed.
create or replace view player_stats with (security_invoker = true) as
with ended as (
  select
    ps.user_id,
    ps.case_id,
    ps.completed_at,
    ps.revealed_at,
    coalesce(s.is_correct, false) as is_correct,
    coalesce(s.score_delta, 0) as score_delta
  from player_sessions ps
  left join submissions s on s.session_id = ps.id
  where ps.status <> 'in_progress'
),
last_miss as (
  select user_id, max(completed_at) as missed_at
  from ended
  where not is_correct
  group by user_id
)
select
  e.user_id,
  sum(e.score_delta)::integer as total_score,
  -- Streak = correct attempts since the most recent miss or fail
  count(*) filter (
    where e.is_correct
      and (lm.missed_at is null or e.completed_at > lm.missed_at)
  )::integer as current_streak,
  count(distinct e.case_id) filter (
    where e.is_correct or e.revealed_at is not null
  )::integer as cases_completed
from ended e
left join last_miss lm on lm.user_id = e.user_id
group by e.user_id;
