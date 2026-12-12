# Author:      Wajid Ali Saleem Chaudhry
# Description: Shapes for the admin audit log (compliance H3). Every
#              field that leaves the server is listed here (S8).

from datetime import datetime
from typing import Literal
from uuid import UUID

from app.api.schemas import ApiModel, OrgRef

# The part of an action before the dot, to filter by
AuditGroup = Literal[
    "case", "case_report", "member", "mfa", "org", "retention", "user"
]


# Who did it, by name; null for the retention job or a deleted account
class AuditActor(ApiModel):
    id: UUID
    name: str


class AuditEvent(ApiModel):
    id: UUID
    action: str
    target_type: str
    target_id: UUID | None
    # Null when the org has since been deleted
    organization: OrgRef | None
    actor: AuditActor | None
    # Names and counts only (decision 15)
    summary: dict
    occurred_at: datetime


class AuditPage(ApiModel):
    events: list[AuditEvent]
    total: int
    page: int
    page_size: int
