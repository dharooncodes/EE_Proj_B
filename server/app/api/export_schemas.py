# Author:      Wajid Ali Saleem Chaudhry
# Description: The shape of the personal data export (H1, GDPR Art. 15
#              and 20). Every field that leaves the server is listed
#              here (S8); bump EXPORT_VERSION when the shape changes.

from datetime import datetime
from typing import Literal
from uuid import UUID

from app.api.schemas import ApiModel, OrgRef

# Lets a reader of an old file know which shape it has
EXPORT_VERSION = 4


class ExportSettings(ApiModel):
    ecg_enabled: bool
    font: str


class ExportProfile(ApiModel):
    id: UUID
    email: str
    display_name: str | None
    pronouns: str | None
    role: str
    organization: OrgRef | None
    created_at: datetime
    accepted_terms_at: datetime
    terms_version: str | None
    # Null for accounts made before the age gate (C2)
    age_confirmed_at: datetime | None
    confirmed_min_age: int | None
    last_active_at: datetime
    # Set while an idle-account deletion warning is pending
    retention_warned_at: datetime | None
    # The generated name, and since when it has been shown (M1)
    leaderboard_nickname: str | None
    leaderboard_opt_in_at: datetime | None
    settings: ExportSettings


# The picture itself, base64-encoded, so the file is self-contained
class ExportAvatar(ApiModel):
    content_type: str
    updated_at: datetime
    data_base64: str


class ExportCaseRef(ApiModel):
    id: UUID
    title: str


class ExportAction(ApiModel):
    label: str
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


class ExportSession(ApiModel):
    id: UUID
    case: ExportCaseRef
    attempt: int
    is_practice: bool
    status: str
    started_at: datetime
    completed_at: datetime | None
    revealed_at: datetime | None
    moves_remaining: int
    starting_points: int
    points_remaining: int
    actions: list[ExportAction]
    submission: ExportSubmission | None
    notes: list[ExportNote]
    questions: list[ExportQuestion]


# Never names who else made a change (their id is their data)
class ExportRoleChange(ApiModel):
    from_role: str
    to_role: str
    from_organization: OrgRef | None
    to_organization: OrgRef | None
    reason: str
    changed_by_self: bool
    changed_at: datetime


class ExportStatusChange(ApiModel):
    case: ExportCaseRef
    from_status: str
    to_status: str
    note: str | None
    attested_no_patient_info: bool
    changed_at: datetime


class ExportAuthoredCase(ApiModel):
    id: UUID
    title: str
    status: str
    created_at: datetime


# A problem report the user filed; who resolved it is not included
class ExportCaseReport(ApiModel):
    case: ExportCaseRef
    category: str
    details: str
    status: str
    resolution_note: str | None
    created_at: datetime
    resolved_at: datetime | None


# One time the user accepted the terms (L1); version and age are null
# for acceptances made before they were recorded
class ExportTermsAcceptance(ApiModel):
    terms_version: str | None
    confirmed_min_age: int | None
    accepted_at: datetime


class DataExport(ApiModel):
    format: Literal["diagnosis-unknown-export"] = "diagnosis-unknown-export"
    version: int = EXPORT_VERSION
    exported_at: datetime
    # Plain-words notes on what is and isn't in the file
    about: list[str]
    profile: ExportProfile
    avatar: ExportAvatar | None
    sessions: list[ExportSession]
    role_changes: list[ExportRoleChange]
    case_status_changes: list[ExportStatusChange]
    authored_cases: list[ExportAuthoredCase]
    case_reports: list[ExportCaseReport]
    terms_acceptances: list[ExportTermsAcceptance]
