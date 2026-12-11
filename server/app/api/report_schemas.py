# Author:      Wajid Ali Saleem Chaudhry
# Description: Shapes for case problem reports (compliance H5). Every
#              field that leaves the server is listed here (S8); the
#              reporter never is (decision 22).

from datetime import datetime
from typing import Literal
from uuid import UUID

from app.api.export_schemas import ExportCaseRef
from app.api.schemas import ApiModel, OrgRef, text

ReportCategory = Literal[
    "clinical_error", "wording", "technical", "inappropriate", "other"
]
ReportStatus = Literal["open", "resolved"]

# --- Requests ---


class NewReport(ApiModel):
    category: ReportCategory
    details: text(1000)


class ResolveReport(ApiModel):
    note: text(500) | None = None  # the reporter sees it in their export


# --- Responses ---


class ReportFiled(ApiModel):
    id: UUID


class ReportItem(ApiModel):
    id: UUID
    case: ExportCaseRef
    # The version the player saw, to compare with the current one
    case_version: int
    organization: OrgRef
    category: ReportCategory
    details: str
    status: ReportStatus
    resolution_note: str | None
    resolved_at: datetime | None
    created_at: datetime


class ReportPage(ApiModel):
    reports: list[ReportItem]
    total: int
    page: int
    page_size: int
