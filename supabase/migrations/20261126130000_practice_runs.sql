-- Author:      Wajid Ali Saleem Chaudhry
-- Description: Practice runs — replaying a finished case (solved,
--              revealed or out of attempts) as often as the player
--              likes, for zero points. They never count towards the
--              score, streak, cases completed or solved counts.

-- --- Practice flag and numbering ---

alter table player_sessions
  add column is_practice boolean not null default false;

-- Scored attempts stay 1-3 and unique per case; practice runs are
-- numbered 1, 2, 3... on their own
alter table player_sessions
  drop constraint player_sessions_attempt_check,
  drop constraint one_row_per_attempt;

alter table player_sessions
  add constraint attempt_in_range
    check (attempt >= 1 and (is_practice or attempt <= 3)),
  -- A practice run can't be revealed: the case is already finished
  add constraint practice_not_revealed
    check (not is_practice or revealed_at is null);

create unique index player_sessions_one_scored_attempt_idx
  on player_sessions (user_id, case_id, attempt)
  where not is_practice;

create unique index player_sessions_one_practice_run_idx
  on player_sessions (user_id, case_id, attempt)
  where is_practice;

-- A practice submission always scores 0 (the API also sends 0)
create function practice_scores_zero() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.score_delta <> 0 and exists (
    select 1 from player_sessions
     where id = new.session_id and is_practice
  ) then
    raise exception 'practice runs score 0'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger submissions_practice_scores_zero
  before insert or update on submissions
  for each row execute function practice_scores_zero();

-- --- player_stats over scored attempts only ---

-- Same as before (20261019120000_game_rules) but practice runs are
-- left out, so a replay can't lift the score or break the streak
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
  where ps.status <> 'in_progress' and not ps.is_practice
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
