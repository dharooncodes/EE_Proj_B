-- Author:      Wajid Ali Saleem Chaudhry
-- Description: player_stats — score, streak and completed count per
--              player, derived from submissions so it can never drift.

-- security_invoker: the view runs with the CALLER's privileges and RLS,
-- not its owner's — otherwise it would silently bypass row security
create view player_stats with (security_invoker = true) as
with scored as (
  select
    ps.user_id,
    s.is_correct,
    s.score_delta,
    s.submitted_at
  from submissions s
  join player_sessions ps on ps.id = s.session_id
),
last_miss as (
  select user_id, max(submitted_at) as missed_at
  from scored
  where not is_correct
  group by user_id
)
select
  sc.user_id,
  sum(sc.score_delta)::integer as total_score,
  -- Streak = correct submissions since the most recent wrong one
  count(*) filter (
    where sc.is_correct
      and (lm.missed_at is null or sc.submitted_at > lm.missed_at)
  )::integer as current_streak,
  count(*)::integer as cases_completed
from scored sc
left join last_miss lm on lm.user_id = sc.user_id
group by sc.user_id;
