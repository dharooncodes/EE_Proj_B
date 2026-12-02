# Author:      Wajid Ali Saleem Chaudhry
# Description: Request and response shapes for profiles, org
#              membership and the admin command centre.

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints

from app.api.schemas import ApiModel, OrgRef
from app.domain.retention import IDLE_DAYS_MAX, IDLE_DAYS_MIN

DisplayName = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=80)
]
OrgName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]
JoinCodeText = Annotated[str, StringConstraints(max_length=20)]
# Blank clears them (the database allows 1-20 characters)
PronounsText = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=20)
]
# Only used to find an existing account, so a shape check is enough
EmailText = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$"
    ),
]
Role = Literal["admin", "org_admin", "author", "player"]

# --- Requests ---


# Blank clears the name, so lists fall back to the email
class UpdateProfile(ApiModel):
    display_name: DisplayName | None


# Set or clear (null or blank) the caller's pronouns
class UpdatePronouns(ApiModel):
    pronouns: PronounsText | None


# Font sets the client knows how to show (matches the users.font check)
FontId = Literal["classic", "modern", "readable", "lexend"]


# Only the settings sent are changed
class UpdateSettings(ApiModel):
    ecg_enabled: bool | None = None
    font: FontId | None = None


class JoinOrg(ApiModel):
    code: JoinCodeText


# What an org admin may hand out
class SetMemberRole(ApiModel):
    role: Literal["player", "author"]


class CreateOrg(ApiModel):
    name: OrgName
    org_admin_email: EmailText | None = None


# Any role, in any org (None = no org; players only)
class PlaceUser(ApiModel):
    role: Role
    organization_id: UUID | None


# A university's idle period in days; null goes back to the platform
# default. The field itself is required, so {} can't clear it.
class SetRetention(ApiModel):
    idle_days: int | None = Field(ge=IDLE_DAYS_MIN, le=IDLE_DAYS_MAX)


# --- Responses ---


class Member(ApiModel):
    id: UUID
    name: str
    email: str
    display_name: str | None
    role: Role
    joined_at: datetime | None


class OrgView(ApiModel):
    id: UUID
    name: str
    type: str
    join_code: str | None  # NRTH-FD26; none for the internal org
    join_code_rotated_at: datetime | None
    member_count: int
    role_counts: dict[str, int]
    retention_idle_days: int | None  # the override; null = default
    effective_idle_days: int
    leaderboard_enabled: bool


class OrgDetail(OrgView):
    members: list[Member]


class OrgListItem(ApiModel):
    id: UUID
    name: str
    type: str
    join_code: str | None
    member_count: int
    retention_idle_days: int | None
    effective_idle_days: int


class UserListItem(ApiModel):
    id: UUID
    email: str
    display_name: str | None
    role: Role
    organization: OrgRef | None
    mfa_enrolled: bool


class UserPage(ApiModel):
    users: list[UserListItem]
    total: int
    page: int
    page_size: int


# What an authenticator reset removed (M4)
class MfaReset(ApiModel):
    factors: int
    sessions: int


class PlatformStats(ApiModel):
    organizations: int
    users: dict[str, int]  # by role
    cases: dict[str, int]  # by status
    active_sessions: int


# Page number for /admin/users (1-based)
PageNumber = Annotated[int, Field(ge=1, le=10_000)]
