# Author:      Wajid Ali Saleem Chaudhry
# Description: The shapes the game rules work on. All frozen: a rule
#              returns a new object instead of changing the one it got.

from dataclasses import dataclass
from datetime import date, datetime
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
    internal_org: bool = False  # owned by our own team, not a university
    public_consent: bool = False  # university approved public sharing
    # Clinical review (H6): its date, and the UTC day content last changed
    clinical_reviewed_on: date | None = None
    content_changed_on: date = date.min
    # The version reviewed (None = unknown) and the one whose save last
    # changed the content
    clinical_reviewed_version: int | None = None
    content_version: int = 1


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
    attested_no_phi: bool = False  # no patient information (C3)


# --- Authoring (Phase 5) ---

# Rows of a case document. id is set for a stored row; a new row has
# none and may carry a key instead, so other rows can point at it
# before it is saved (a symptom revealed by a new investigation).
# Positions are not stored here: a list's order is its order.


# A history section shown from the start, e.g. "Presenting complaint"
@dataclass(frozen=True)
class HistoryRow:
    section: str
    body: str
    id: Id | None = None
    key: str | None = None


# A vital sign shown from the start
@dataclass(frozen=True)
class VitalRow:
    label: str
    value: str
    unit: str | None = None
    id: Id | None = None
    key: str | None = None


# One Patient Story entry; story_day 1 = day of admission
@dataclass(frozen=True)
class TimelineRow:
    source: str  # patient / nurse / doctor
    story_day: int
    body: str
    story_time: str | None = None  # "HH:MM"
    id: Id | None = None
    key: str | None = None


# An investigation (1-2 moves) or consult (free hint) and its result
@dataclass(frozen=True)
class ActionRow:
    kind: str  # investigation / consult
    label: str
    cost: int
    result_title: str
    result_body: str
    result_medical_detail: str | None = None
    id: Id | None = None
    key: str | None = None


# A symptom; revealed_by is an action's id or new-row key (None =
# known from the start)
@dataclass(frozen=True)
class SymptomRow:
    name: str
    is_key_symptom: bool = False
    revealed_by: str | None = None
    id: Id | None = None
    key: str | None = None


# Everything an author edits, as one document
@dataclass(frozen=True)
class CaseDocument:
    title: str
    summary: str
    discipline_id: Id
    difficulty: str  # easy / medium / hard
    visibility: str  # public / org
    starting_moves: int
    hint_limit: int
    correct_category_id: Id | None
    patient_name: str
    patient_age: int
    patient_sex: str
    patient_occupation: str | None = None
    history: tuple[HistoryRow, ...] = ()
    vitals: tuple[VitalRow, ...] = ()
    timeline: tuple[TimelineRow, ...] = ()
    actions: tuple[ActionRow, ...] = ()
    symptoms: tuple[SymptomRow, ...] = ()


# What one save does to one child list: rows to insert (new), rows to
# update (stored id) and stored ids to delete. Rows keep their place
# in the document, which becomes their position.
@dataclass(frozen=True)
class ListPlan[Row]:
    inserts: tuple[Row, ...] = ()
    updates: tuple[Row, ...] = ()
    deletes: tuple[Id, ...] = ()


# What one save does to every child list of a case
@dataclass(frozen=True)
class SavePlan:
    history: ListPlan[HistoryRow]
    vitals: ListPlan[VitalRow]
    timeline: ListPlan[TimelineRow]
    actions: ListPlan[ActionRow]
    symptoms: ListPlan[SymptomRow]


# An organisation as membership rules see it
@dataclass(frozen=True)
class Org:
    id: Id
    type: str  # internal / university


# Audit row for role_changes (S4)
@dataclass(frozen=True)
class RoleChange:
    user_id: Id
    changed_by: Id
    from_role: str
    to_role: str
    from_org_id: Id | None
    to_org_id: Id | None
    reason: str  # join / leave / promote / demote / remove / assign
    changed_at: datetime
