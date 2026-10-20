# Author:      Wajid Ali Saleem Chaudhry
# Description: The shapes the game rules work on. All frozen: a rule
#              returns a new object instead of changing the one it got.

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

# Ids are UUIDs from the database; tests may use plain strings
type Id = UUID | str


# One attempt at a case, as the rules see it while it is played
@dataclass(frozen=True)
class Session:
    case_id: Id
    status: str  # in_progress / submitted / failed
    moves_remaining: int
    starting_points: int
    points_remaining: int
    taken_action_ids: tuple[Id, ...] = ()
    hints_used: int = 0


# Something a move buys: an investigation (1-2 moves) or a free hint
@dataclass(frozen=True)
class Action:
    id: Id
    case_id: Id
    kind: str  # investigation / consult
    cost: int


# How an earlier attempt ended, for working out retries and reveals
@dataclass(frozen=True)
class AttemptRecord:
    attempt: int
    status: str
    is_correct: bool | None = None
    confidence: str | None = None
    revealed: bool = False


# Moves and pool a new attempt starts with
@dataclass(frozen=True)
class NewAttempt:
    attempt: int
    moves_remaining: int
    starting_points: int
    points_remaining: int


# A symptom and the action that unlocks it (None = known from start)
@dataclass(frozen=True)
class Symptom:
    name: str
    revealed_by_action_id: Id | None


# The parts of a case the review workflow looks at
@dataclass(frozen=True)
class CaseForReview:
    id: Id
    organization_id: Id
    status: str  # draft / in_review / published
    visibility: str  # public / org
    correct_category_id: Id | None


# Who is asking: their role and org come from our users table (S3)
@dataclass(frozen=True)
class Actor:
    id: Id
    role: str  # admin / org_admin / author / player
    organization_id: Id | None


# Audit row for case_status_changes (S12)
@dataclass(frozen=True)
class StatusChange:
    case_id: Id
    from_status: str
    to_status: str
    changed_by: Id
    changed_at: datetime
