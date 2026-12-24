# Author:      Wajid Ali Saleem Chaudhry
# Description: Shapes for university offboarding (compliance H2): the
#              export handed back to the university, the typed
#              confirmation and the deletion summary. Every field that
#              leaves the server is listed here (S8).

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field

from app.api.author_schemas import (
    ActionOut,
    HistoryOut,
    SymptomOutFull,
    TimelineOut,
    VitalOut,
)
from app.api.schemas import ApiModel

# Lets a reader of an old file know which shape it has
ORG_EXPORT_VERSION = 3

# --- Requests ---


# The org's exact name, typed by the admin
class DeleteOrg(ApiModel):
    confirm_name: Annotated[str, Field(min_length=1, max_length=200)]


# --- Responses ---


# What was deleted, as also written to audit_events
class OrgDeleted(ApiModel):
    name: str
    members: int
    cases: int
    attempts_on_cases: int


class ExportOrg(ApiModel):
    id: UUID
    name: str
    type: str
    created_at: datetime
    retention_idle_days: int | None  # null = platform default
    leaderboard_enabled: bool


class ExportMember(ApiModel):
    id: UUID
    email: str
    display_name: str | None
    pronouns: str | None
    role: str
    created_at: datetime
    last_active_at: datetime
    # Null for members placed before join records were kept
    joined_at: datetime | None


# changedBy is a member's id, or null for anyone else
class ExportStatusChange(ApiModel):
    from_status: str
    to_status: str
    changed_at: datetime
    note: str | None
    attested_no_phi: bool
    changed_by: UUID | None


# A problem reported on a case (H5); who sent it is never included
class ExportReport(ApiModel):
    case_version: int
    category: str
    details: str
    status: str
    resolution_note: str | None
    created_at: datetime
    resolved_at: datetime | None


# A case in the editor's document format, plus its history and reports
class ExportCase(ApiModel):
    id: UUID
    status: str
    version: int
    created_at: datetime
    updated_at: datetime
    created_by: UUID | None
    title: str
    summary: str
    discipline_id: UUID
    difficulty: str
    visibility: str
    starting_moves: int
    hint_limit: int
    correct_category_id: UUID | None
    patient_name: str
    patient_age: int
    patient_sex: str
    patient_occupation: str | None
    # Clinical review (H6): the university's own content metadata
    clinical_reviewer_name: str | None
    clinical_reviewer_credentials: str | None
    clinical_reviewed_on: date | None
    # The review covers the content if its version is no older
    clinical_reviewed_version: int | None
    content_changed_at: datetime
    content_version: int
    # When the university approved it for the public library (H4)
    public_consent_at: datetime | None
    history: list[HistoryOut]
    vitals: list[VitalOut]
    timeline: list[TimelineOut]
    actions: list[ActionOut]
    symptoms: list[SymptomOutFull]
    status_changes: list[ExportStatusChange]
    reports: list[ExportReport]


class ExportCaseRef(ApiModel):
    id: UUID
    title: str


# An attempted case; no title while another university has withdrawn it
class ExportAttemptCase(ApiModel):
    id: UUID
    title: str | None


class ExportMove(ApiModel):
    label: str | None  # null when the case's title is
    kind: str
    spent_at: datetime


class ExportSubmission(ApiModel):
    answer: str
    confidence: str
    is_correct: bool
    score_delta: int
    submitted_at: datetime


class ExportNote(ApiModel):
    body: str
    created_at: datetime
    updated_at: datetime | None


class ExportQuestion(ApiModel):
    body: str
    asked_at: datetime


class ExportAttempt(ApiModel):
    id: UUID
    user_id: UUID
    case: ExportAttemptCase
    attempt: int
    is_practice: bool
    status: str
    started_at: datetime
    completed_at: datetime | None
    revealed_at: datetime | None
    moves_remaining: int
    starting_points: int
    points_remaining: int
    actions: list[ExportMove]
    submission: ExportSubmission | None
    notes: list[ExportNote]
    questions: list[ExportQuestion]


# Plays of one org case that aren't in `attempts`: counts only
class ExportOutsidePlays(ApiModel):
    case: ExportCaseRef
    attempts: int
    players: int


class OrgExport(ApiModel):
    format: Literal["diagnosis-unknown-org-export"] = (
        "diagnosis-unknown-org-export"
    )
    version: int = ORG_EXPORT_VERSION
    exported_at: datetime
    about: list[str]
    organization: ExportOrg
    members: list[ExportMember]
    cases: list[ExportCase]
    attempts: list[ExportAttempt]
    outside_plays: list[ExportOutsidePlays]
