# Author:      Wajid Ali Saleem Chaudhry
# Description: Report a problem with a case (compliance H5): any
#              player files one; org admins and internal admins work
#              through the reports they handle (decision 21).

from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg_pool import ConnectionPool

from app.api.deps import (
    case_id_param,
    current_user,
    get_pool,
    report_handler,
    report_id_param,
)
from app.api.member_schemas import PageNumber
from app.api.report_schemas import (
    NewReport,
    ReportFiled,
    ReportItem,
    ReportPage,
    ReportStatus,
    ResolveReport,
)
from app.domain.models import Actor
from app.services import reports

router = APIRouter()

Pool = Depends(get_pool)
Handler = Depends(report_handler)


# File a report on a visible case; 409 while one is open, 429 after
# 10 in a day (decision 24)
@router.post(
    "/cases/{case_id}/reports", response_model=ReportFiled, status_code=201
)
def file_report(
    body: NewReport,
    user: Actor = Depends(current_user),  # first: no token -> 401
    case_id: UUID = Depends(case_id_param),
    pool: ConnectionPool = Pool,
):
    report_id = reports.file_report(
        pool, user, case_id, body.category, body.details
    )
    return {"id": report_id}


# The caller's report queue, 50 to a page, newest first
@router.get("/reports", response_model=ReportPage)
def list_reports(
    user: Actor = Handler,
    pool: ConnectionPool = Pool,
    status: ReportStatus = "open",
    page: PageNumber = 1,
):
    return reports.queue(pool, user, status, page)


# Mark a report resolved, with an optional note. Handlers see it, and
# so does the reporter in their data export.
@router.post("/reports/{report_id}/resolve", response_model=ReportItem)
def resolve_report(
    body: ResolveReport,
    user: Actor = Handler,
    report_id: UUID = Depends(report_id_param),
    pool: ConnectionPool = Pool,
):
    return reports.move(pool, user, report_id, "resolved", body.note)


# Put a resolved report back in the open queue
@router.post("/reports/{report_id}/reopen", response_model=ReportItem)
def reopen_report(
    user: Actor = Handler,
    report_id: UUID = Depends(report_id_param),
    pool: ConnectionPool = Pool,
):
    return reports.move(pool, user, report_id, "open")
