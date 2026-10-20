# Phase 2 — Game Logic: What Was Done

**Branch:** `feat/phase-2-logic` · **Date:** 2026-10-19
**Plan reference:** [BUILD_PLAN.md](../BUILD_PLAN.md) §5, §6, §8 Phase 2,
§9 (scoring values)

> **2026-10-20:** the server was rebuilt in Python (BUILD_PLAN §9).
> The rules below are unchanged; this note now uses the Python file
> and function names. The JavaScript originals are in git history.

This note explains the game rules Phase 2 wrote down in code: how a
case is scored, what a move costs, when a player can retry, and who can
move a case through review. Nothing calls these rules yet — the Player
API (Phase 3) and the authoring tools (Phase 5) will.

---

## TL;DR

- All the rules live in **`server/app/domain/`** as plain functions:
  no database, no network, same answer every time. That makes them
  easy to test completely.
- Every number (points, costs, percentages) is in **one file**,
  `rules.py`, so rebalancing the game is a one-line change.
- **86 unit tests** cover every branch; `npm test` now **fails** if
  branch coverage of `app/domain` drops below 100%.
- One migration adds what the rules need to store: retries, the
  points pool, free hints, ARIA questions, university admins and a
  log of every case status change. Database tests check it.

---

## 1. Trying it

```bash
npm test                    # unit tests + coverage report
npx supabase db reset       # apply the new migration (Docker running)
npm run test:db             # the database (and, since Phase 3, API) tests
```

---

## 2. How scoring works

Each case is worth a **points pool** set by its difficulty:

| Difficulty | Pool |
|---|---|
| Easy | 500 |
| Medium | 1000 |
| Hard | 1500 |

While playing, the pool shrinks:

| Action | Moves | Points |
|---|---|---|
| Investigation (ECG, bloods, …) | 1 or 2 | −5% of the pool |
| Ask ARIA a yes/no question | 2 | −15% of the pool |
| Consultant hint (Dr. Nadia Chen) | 0 | free — 1 or 2 per case |

Percentages are of the attempt's **starting** pool, so each
investigation costs the same no matter when it's taken. If the pool
reaches 0 the attempt **fails**.

When the player submits a diagnosis:

- **Wrong:** 0 points.
- **Correct:** remaining pool + 2% of the pool for every unspent move,
  then × 0.8 (Unsure), × 1 (Reasonably Confident) or × 1.2 (Certain).

**Worked example** — medium case, 10 moves. Three investigations
(4 moves, −150) and one ARIA question (2 moves, −150) leave 4 moves and
700 points. Bonus: 4 × 20 = 80. Correct and Reasonably Confident: 780.
Certain: 936. Unsure: 624.

## 3. Retries and revealing the answer

After a wrong answer or a failed attempt the player can:

- **Retry** — attempt 2 starts with 75% of the pool, attempt 3 with
  50%. Moves reset to the full amount each time.
- **Reveal the solution** — ends the case for that player.

A wrong answer marked **Certain** burns a retry (attempt 1 → 3, or
attempt 2 → no retries left). Without this, Certain would always be
the best choice, since a wrong answer scores 0 either way.

Once a case is solved or revealed, it can't be played again.

## 4. Who can move a case through review

| Change | Author | Org admin (own org) | Internal admin |
|---|---|---|---|
| draft → in_review | ✓ | ✓ | ✓ |
| in_review → draft (reject) | | ✓ | ✓ |
| in_review → published | | ✓ (`org` cases only) | ✓ |
| published → draft (unpublish) | | ✓ | ✓ |

Anything else (skipping review, same status, unknown status) is
refused for everyone. A case can't be published without a correct
answer. Each allowed change returns the row to save in
`case_status_changes`: who, when, from and to.

## 5. The files

| File | What it decides |
|---|---|
| `rules.py` | Every game-balance number |
| `errors.py` | `DomainError` with a stable `code` (e.g. `NOT_ENOUGH_MOVES`) for Phase 3 to turn into HTTP responses |
| `models.py` | Frozen dataclasses the rules work on: `Session`, `Action`, `AttemptRecord`, … |
| `scoring.py` | `starting_points`, `score_submission` |
| `moves.py` | `spend_move`, `ask_question`, `revealed_symptoms` |
| `attempts.py` | `next_attempt`, `reveal_solution` |
| `case_status.py` | `transition_case_status` |

Functions never change what they're given; the dataclasses are frozen,
so a rule returns a new `Session` and the API saves it.

**Rounding:** a deduction is rounded half **up** (18.75 → 19, 12.5 →
13). Python's built-in `round()` sends halves to the nearest *even*
number (12.5 → 12), so `percent_of` uses integer maths instead:
`(points * percent + 50) // 100`.

## 6. Database changes

Migration `20261019120000_game_rules.sql`:

- `org_admin` role; `failed` session status.
- `cases.hint_limit` (1–2). Hints cost 0; investigations 1–2 moves.
- `player_sessions`: `attempt` (1–3, once each per player and case),
  `starting_points`, `points_remaining` (between 0 and the start),
  `revealed_at` (only on an ended attempt).
- `session_questions` — ARIA log, append-only.
- `case_status_changes` — review audit trail, append-only (S12).
- `player_stats` rebuilt over ended attempts: a failed attempt now
  breaks the streak, and a case counts as completed once it's solved
  or revealed (a retry is not a second case).

## 7. Left for later phases

- **Phase 3 must lock the session row** while spending a move or
  submitting (`select … for update`), or two requests at once could
  both spend the same moves. The functions are pure; they can't
  prevent this alone.
- ARIA itself is still a stub — questions are charged and logged,
  but nothing answers them yet.
- An org admin can currently approve a case they submitted
  themselves.
