# Author:      Wajid Ali Saleem Chaudhry
# Description: Request and response shapes for the authoring API.
#              A draft may be incomplete, so text may be blank here;
#              the domain rules decide what a save or review needs.

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, Field, StringConstraints

from app.api.schemas import (
    NO_NUL,
    SINGLE_LINE,
    ActionMenuItem,
    ApiModel,
    CaseDetail,
    Category,
    DisciplineRef,
    OrgRef,
)

# --- Field types ---


# Trimmed text that may be blank in a draft, up to max_length
def draft_text(max_length: int):
    return Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            max_length=max_length,
            pattern=NO_NUL,
        ),
    ]


# Optional text in, None for blank
def _none_if_blank(value: str | None) -> str | None:
    return value or None


ShortText = draft_text(200)
# Shown in lists and headings, so one line
TitleText = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, max_length=200, pattern=SINGLE_LINE
    ),
]
LongText = draft_text(5000)
# Optional text: blank becomes None
OptionalShort = Annotated[
    ShortText | None, AfterValidator(_none_if_blank), Field(default=None)
]
OptionalLong = Annotated[
    LongText | None, AfterValidator(_none_if_blank), Field(default=None)
]

# Whole numbers kept well inside Postgres integer range; the domain
# rules give the friendly limits (age 0-130, moves 1-30, ...)
SmallInt = Annotated[int, Field(ge=-1000, le=1000)]

# A new row's client-side key, so a symptom can point at a new action
RowKey = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{1,40}$")]
# An action's id or new-row key
RowRef = Annotated[str, StringConstraints(max_length=64)]
StoryTime = Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):\d\d$")]

MAX_ROWS = 50  # per list (S13)

CaseStatus = Literal["draft", "in_review", "published"]
NoteText = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=2000, pattern=NO_NUL),
]


# --- Requests: the case document ---


# Shared by every row: a stored id, or a key for a new row
class RowIn(ApiModel):
    id: UUID | None = None
    key: RowKey | None = None


class HistoryIn(RowIn):
    section: ShortText
    body: LongText


class VitalIn(RowIn):
    label: ShortText
    value: ShortText
    unit: OptionalShort


class TimelineIn(RowIn):
    source: Literal["patient", "nurse", "doctor"]
    story_day: SmallInt
    story_time: StoryTime | None = None
    body: LongText


class ActionIn(RowIn):
    kind: Literal["investigation", "consult"]
    label: ShortText
    cost: SmallInt
    result_title: ShortText
    result_body: LongText
    result_medical_detail: OptionalLong


class SymptomIn(RowIn):
    name: ShortText
    is_key_symptom: bool = False
    revealed_by: RowRef | None = None


# Everything an author edits. Lists are replaced whole on save.
class CaseDocumentIn(ApiModel):
    title: TitleText
    summary: LongText
    discipline_id: UUID
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    visibility: Literal["public", "org"] = "org"
    starting_moves: SmallInt = 10
    hint_limit: SmallInt = 1
    correct_category_id: UUID | None = None
    patient_name: ShortText
    patient_age: SmallInt
    patient_sex: ShortText
    patient_occupation: OptionalShort
    history: Annotated[list[HistoryIn], Field(max_length=MAX_ROWS)] = []
    vitals: Annotated[list[VitalIn], Field(max_length=MAX_ROWS)] = []
    timeline: Annotated[list[TimelineIn], Field(max_length=MAX_ROWS)] = []
    actions: Annotated[list[ActionIn], Field(max_length=MAX_ROWS)] = []
    symptoms: Annotated[list[SymptomIn], Field(max_length=MAX_ROWS)] = []


# The case version the caller was looking at (EDIT_CONFLICT if stale),
# so nobody overwrites or vouches for content they haven't seen
SeenVersion = Annotated[int, Field(ge=1)]


# A save names the version it was based on
class SaveCase(CaseDocumentIn):
    version: SeenVersion


# attestNoPatientData: required true to submit or publish (C3)
class ChangeStatus(ApiModel):
    version: SeenVersion
    to: CaseStatus
    note: NoteText | None = None
    attest_no_patient_data: bool = False


# agreeLicence: required true; the university agrees to share the
# case under the content licence in the terms (H4)
class GivePublicConsent(ApiModel):
    version: SeenVersion
    agree_licence: bool = False


# Who clinically reviewed the case, their credentials and when (H6).
# Free text: the reviewer need not have an account (decision 6).
ReviewerText = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=120,
        pattern=SINGLE_LINE,
    ),
]


class RecordClinicalReview(ApiModel):
    version: SeenVersion
    reviewer_name: ReviewerText
    reviewer_credentials: ReviewerText
    reviewed_on: date


# --- Responses ---

ReviewState = Literal["missing", "outdated", "overdue", "current"]


# The clinical review fields every staff view of a case carries (H6)
class ReviewOut(ApiModel):
    clinical_reviewer_name: str | None
    clinical_reviewer_credentials: str | None
    clinical_reviewed_on: date | None
    content_changed_at: datetime
    review_state: ReviewState
    review_due_on: date | None


class HistoryOut(ApiModel):
    id: UUID
    section: str
    body: str


class VitalOut(ApiModel):
    id: UUID
    label: str
    value: str
    unit: str | None


class TimelineOut(ApiModel):
    id: UUID
    source: str
    story_day: int
    story_time: str | None
    body: str


class ActionOut(ApiModel):
    id: UUID
    kind: str
    label: str
    cost: int
    result_title: str
    result_body: str
    result_medical_detail: str | None


class SymptomOutFull(ApiModel):
    id: UUID
    name: str
    is_key_symptom: bool
    revealed_by: UUID | None


# The full document for the editor, answer included
class AuthorCase(ReviewOut):
    id: UUID
    status: CaseStatus
    version: int
    organization: OrgRef
    has_attempts: bool
    updated_at: datetime
    # Status changes this caller may make right now
    next_statuses: list[CaseStatus]
    # When the university approved public sharing (H4), and whether
    # this caller may approve it now
    public_consent_at: datetime | None
    can_give_public_consent: bool
    # Whether this caller may record the clinical review (H6)
    can_record_review: bool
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
    history: list[HistoryOut]
    vitals: list[VitalOut]
    timeline: list[TimelineOut]
    actions: list[ActionOut]
    symptoms: list[SymptomOutFull]


# One row of the author list and review queue
class AuthorCaseSummary(ApiModel):
    id: UUID
    title: str
    discipline: DisciplineRef
    status: CaseStatus
    visibility: str
    version: int
    organization: OrgRef
    author_name: str | None
    has_attempts: bool
    updated_at: datetime
    # Public-share approval (H4): needed? and when it was given
    needs_public_consent: bool
    public_consent_at: datetime | None
    # Clinical review (H6): its date and the staff badge state
    clinical_reviewed_on: date | None
    review_state: ReviewState
    review_due_on: date | None


class StatusChangeOut(ApiModel):
    from_status: CaseStatus
    to_status: CaseStatus
    changed_by_name: str | None
    changed_at: datetime
    note: str | None
    attested_no_phi: bool


# An action with its result, as a reviewer sees it
class PreviewAction(ActionMenuItem):
    result_title: str
    result_body: str
    result_medical_detail: str | None


class PreviewSymptom(ApiModel):
    name: str
    is_key_symptom: bool
    revealed_by: UUID | None


# What players will see, with everything unlocked and the answer
class CasePreview(CaseDetail):
    status: CaseStatus
    # Sent back with a review action, to show what was reviewed
    version: int
    # Public-share approval (H4): needed? and when it was given
    needs_public_consent: bool
    public_consent_at: datetime | None
    # Whether the credited review covers this content (H6)
    review_state: ReviewState
    actions: list[PreviewAction]
    symptoms: list[PreviewSymptom]
    correct_category: Category | None
