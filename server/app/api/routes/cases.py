# Author:      Wajid Ali Saleem Chaudhry
# Description: Read-only case library for players — only published
#              cases they may see (S7), never the answer (S8).

from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg_pool import ConnectionPool

from app.api.deps import case_id_param, current_user, get_pool
from app.api.errors import not_found
from app.api.schemas import CaseDetail, CaseSummary, Category
from app.db.cases import (
    find_case_content,
    find_visible_case,
    list_hypothesis_categories,
    list_visible_cases,
)
from app.domain.models import Actor

router = APIRouter()


# Public library plus the player's own org's cases
@router.get("/cases", response_model=list[CaseSummary])
def list_cases(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        return list_visible_cases(conn, user.organization_id)


# Briefing: patient, history, vitals, story and the action menu
@router.get("/cases/{case_id}", response_model=CaseDetail)
def read_case(
    user: Actor = Depends(current_user),  # first: no token -> 401
    case_id: UUID = Depends(case_id_param),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        case = find_visible_case(conn, case_id, user.organization_id)
        # Another org's case gets the same 404 as a missing one (S7)
        if case is None:
            raise not_found("Case")
        return case | find_case_content(conn, case_id)


# Every category a diagnosis can name
@router.get("/hypothesis-categories", response_model=list[Category])
def list_categories(
    _user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        return list_hypothesis_categories(conn)
