# Author:      Wajid Ali Saleem Chaudhry
# Description: Request and response shapes. Requests are validated
#              here (S13); responses list every field that may leave
#              the server, so nothing else can leak (S8). JSON uses
#              camelCase to match the React client.

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel


# snake_case in Python, camelCase on the wire; unknown request keys
# (a "role", a "score") are ignored
class ApiModel(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="ignore"
    )


# Postgres text can't hold a NUL character; everything else,
# newlines included, is fine in longer text
NO_NUL = r"^[^\x00]*$"

# No control or invisible layout characters in one-line fields: names
# end up in email bodies and admin lists (M14). Covers C0 and C1
# controls with DEL, line and paragraph separators, and bidi overrides
# and isolates that could reorder text around the name. Checked after
# the outer whitespace is stripped.
SINGLE_LINE = (
    r"^[^\x00-\x1f\x7f-\x9f"
    r"\u2028\u2029\u202a-\u202e\u2066-\u2069]*$"
)


# Trimmed free text within the database's length limit
def text(max_length: int):
    return Annotated[
        str,
        StringConstraints(
            strip_whitespace=True,
            min_length=1,
            max_length=max_length,
            pattern=NO_NUL,
        ),
    ]


QuestionText = text(500)
NoteText = text(5000)
Confidence = Literal["unsure", "reasonably_confident", "certain"]

# --- Requests ---


# Terms must be explicitly accepted (S22), naming the version shown
# (C1), and the minimum age shown at sign-up confirmed (C2); role/org
# cannot be sent (S4)
class CreateProfile(ApiModel):
    accepted_terms: Literal[True]
    terms_version: Annotated[str, Field(min_length=1, max_length=40)]
    confirmed_min_age: Annotated[int, Field(ge=13, le=120)]


# Accepting the terms again (L1) takes the same answers as sign-up
class AcceptTerms(CreateProfile):
    pass


class StartSession(ApiModel):
    case_id: UUID
    # Replay a finished case for zero points
    practice: bool = False


class TakeAction(ApiModel):
    action_id: UUID


class AskQuestion(ApiModel):
    body: QuestionText


class AddNote(ApiModel):
    body: NoteText


# No score or correctness field: the server works those out (S10)
class SubmitDiagnosis(ApiModel):
    hypothesis_category_id: UUID
    confidence: Confidence


# --- Responses: profile ---


class OrgRef(ApiModel):
    id: UUID
    name: str


class Profile(ApiModel):
    id: UUID
    role: str
    organization_id: UUID | None
    organization: OrgRef | None
    email: str
    display_name: str | None
    pronouns: str | None
    # When the profile picture last changed; null = none (initials)
    avatar_updated_at: datetime | None
    accepted_terms_at: datetime
    # Terms version accepted; null = before versions were recorded
    terms_version: str | None
    # Must accept the current terms or minimum age before anything else
    # works (L1); only GET /me and POST /me/accept-terms report it, as
    # every other route already refuses such a user
    needs_terms_acceptance: bool = False
    # The minimum age the accept screen must confirm (the server's
    # setting); only GET /me and POST /me/accept-terms fill it in
    min_age: int | None = None
    # Display settings (moving ECG line, font set)
    ecg_enabled: bool
    font: str
    # Has a verified authenticator (two-step sign-in, M4)
    mfa_enrolled: bool


class Stats(ApiModel):
    total_score: int
    current_streak: int
    cases_completed: int


# --- Responses: cases ---


class Category(ApiModel):
    id: UUID
    slug: str
    name: str


class DisciplineRef(ApiModel):
    slug: str
    name: str


class Discipline(DisciplineRef):
    id: UUID
    # Published cases the caller can see; hidden ones never count (S7)
    case_count: int
    # Of those, how many the caller has diagnosed correctly
    solved_count: int


class CaseSummary(ApiModel):
    id: UUID
    title: str
    summary: str
    discipline: DisciplineRef
    difficulty: str
    visibility: str
    starting_moves: int
    hint_limit: int


class HistoryItem(ApiModel):
    section: str
    body: str


class VitalSign(ApiModel):
    label: str
    value: str
    unit: str | None


class TimelineEvent(ApiModel):
    source: str
    story_day: int
    story_time: str | None
    body: str


# What an action costs — never its result (S8)
class ActionMenuItem(ApiModel):
    id: UUID
    kind: str
    label: str
    cost: int


class SymptomOut(ApiModel):
    name: str
    is_key_symptom: bool


class CaseDetail(CaseSummary):
    # The credit line (H6): the owning university, never the author,
    # and the clinical review, null on cases published before H6
    organization_name: str
    clinical_reviewer_name: str | None
    clinical_reviewer_credentials: str | None
    clinical_reviewed_on: date | None
    patient_name: str
    patient_age: int
    patient_sex: str
    patient_occupation: str | None
    history: list[HistoryItem]
    vitals: list[VitalSign]
    timeline: list[TimelineEvent]
    actions: list[ActionMenuItem]
    symptoms: list[SymptomOut]


# --- Responses: sessions ---


# An action the player has paid for, with its result
class TakenAction(ActionMenuItem):
    result_title: str
    result_body: str
    result_medical_detail: str | None
    spent_at: datetime


class Question(ApiModel):
    id: UUID
    body: str
    asked_at: datetime


# updated_at stays null until the note is first edited
class Note(ApiModel):
    id: UUID
    body: str
    created_at: datetime
    updated_at: datetime | None


class SubmissionOut(ApiModel):
    hypothesis_category_id: UUID
    confidence: Confidence
    is_correct: bool
    score: int
    submitted_at: datetime


# One row of the caller's attempt list
class SessionSummary(ApiModel):
    id: UUID
    case_id: UUID
    case_title: str
    # False once the case is unpublished or the player left its org:
    # the attempt is listed but can't be opened (M13)
    visible: bool
    attempt: int
    # A zero-point replay of a finished case
    is_practice: bool
    status: str
    moves_remaining: int
    points_remaining: int
    # Outcome: null until submitted (and for failed attempts)
    is_correct: bool | None
    score: int | None
    revealed_at: datetime | None
    started_at: datetime
    completed_at: datetime | None
    can_retry: bool
    can_reveal: bool
    # Finished case: may be replayed for zero points
    can_practice: bool


class SessionView(ApiModel):
    id: UUID
    case_id: UUID
    attempt: int
    # A zero-point replay of a finished case
    is_practice: bool
    status: str
    moves_remaining: int
    starting_points: int
    points_remaining: int
    revealed_at: datetime | None
    started_at: datetime
    completed_at: datetime | None
    difficulty: str
    starting_moves: int
    hint_limit: int
    hints_used: int
    actions: list[TakenAction]
    symptoms: list[SymptomOut]
    questions: list[Question]
    notes: list[Note]
    submission: SubmissionOut | None
    can_retry: bool
    can_reveal: bool
    # Finished case: may be replayed for zero points
    can_practice: bool
    # Only once the case is solved or revealed (S8)
    correct_category: Category | None


class AnsweredQuestion(Question):
    answer: str


class QuestionResult(ApiModel):
    question: AnsweredQuestion
    session: SessionView


class SubmissionResult(ApiModel):
    is_correct: bool
    score: int
    session: SessionView
