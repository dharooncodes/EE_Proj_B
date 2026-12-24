# Author:      Wajid Ali Saleem Chaudhry
# Description: /author/cases — writing and reviewing cases. Authors
#              and org admins work only in their own org (S5); every
#              status change goes through review and is logged (S12).

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from psycopg_pool import ConnectionPool

from app.api.author_schemas import (
    AuthorCase,
    AuthorCaseSummary,
    CaseDocumentIn,
    CasePreview,
    CaseStatus,
    ChangeStatus,
    GivePublicConsent,
    RecordClinicalReview,
    SaveCase,
    StatusChangeOut,
)
from app.api.deps import case_id_param, get_pool, staff_user
from app.domain.models import Actor, CaseDocument
from app.services import authoring

router = APIRouter(prefix="/author/cases")

# Shared dependencies; the caller is checked first, so no token is a
# 401 and a player is a 403 even for a malformed id
Staff = Depends(staff_user)
Pool = Depends(get_pool)
CaseId = Depends(case_id_param)


# The request body as the domain's document
def _document(body: CaseDocumentIn) -> CaseDocument:
    fields = body.model_dump(exclude={"version"})
    return authoring.to_document(fields, fields)


# Cases the caller may author or review; ?status=in_review is the
# review queue (own org for org admins, every org for admins)
@router.get("", response_model=list[AuthorCaseSummary])
def list_cases(
    user: Actor = Staff,
    pool: ConnectionPool = Pool,
    status: CaseStatus | None = Query(default=None),
):
    return authoring.list_cases(pool, user, status)


# Start a draft in the caller's org (201)
@router.post("", response_model=AuthorCase, status_code=201)
def create_case(
    body: CaseDocumentIn, user: Actor = Staff, pool: ConnectionPool = Pool
):
    case_id = authoring.create_case(pool, user, _document(body))
    return authoring.describe_case(pool, case_id, user)


# The editor's document, answer included
@router.get("/{case_id}", response_model=AuthorCase)
def read_case(
    user: Actor = Staff, case_id: UUID = CaseId, pool: ConnectionPool = Pool
):
    return authoring.describe_case(pool, case_id, user)


# Save the whole document over a draft (version must be current)
@router.put("/{case_id}", response_model=AuthorCase)
def save_case(
    body: SaveCase,
    user: Actor = Staff,
    case_id: UUID = CaseId,
    pool: ConnectionPool = Pool,
):
    authoring.save_case(pool, case_id, user, _document(body), body.version)
    return authoring.describe_case(pool, case_id, user)


# Delete a draft nobody has played (204)
@router.delete("/{case_id}", status_code=204)
def delete_case(
    user: Actor = Staff, case_id: UUID = CaseId, pool: ConnectionPool = Pool
):
    authoring.delete_case(pool, case_id, user)
    return Response(status_code=204)


# Submit, reject (with a note), approve or unpublish
@router.post("/{case_id}/status", response_model=AuthorCase)
def change_status(
    body: ChangeStatus,
    user: Actor = Staff,
    case_id: UUID = CaseId,
    pool: ConnectionPool = Pool,
):
    authoring.change_status(
        pool,
        case_id,
        user,
        body.version,
        body.to,
        body.note,
        body.attest_no_patient_data,
    )
    return authoring.describe_case(pool, case_id, user)


# The university admin approves a case for the public library (H4)
@router.post("/{case_id}/public-consent", response_model=AuthorCase)
def give_public_consent(
    body: GivePublicConsent,
    user: Actor = Staff,
    case_id: UUID = CaseId,
    pool: ConnectionPool = Pool,
):
    authoring.give_public_consent(
        pool, case_id, user, body.version, body.agree_licence
    )
    return authoring.describe_case(pool, case_id, user)


# Record who clinically reviewed the case and when (H6)
@router.put("/{case_id}/clinical-review", response_model=AuthorCase)
def record_clinical_review(
    body: RecordClinicalReview,
    user: Actor = Staff,
    case_id: UUID = CaseId,
    pool: ConnectionPool = Pool,
):
    authoring.record_clinical_review(
        pool,
        case_id,
        user,
        body.version,
        body.reviewer_name,
        body.reviewer_credentials,
        body.reviewed_on,
    )
    return authoring.describe_case(pool, case_id, user)


# Who moved the case between statuses, when, and why
@router.get("/{case_id}/history", response_model=list[StatusChangeOut])
def read_history(
    user: Actor = Staff, case_id: UUID = CaseId, pool: ConnectionPool = Pool
):
    return authoring.case_history(pool, case_id, user)


# The case as players will see it, all unlocked, with the answer
@router.get("/{case_id}/preview", response_model=CasePreview)
def read_preview(
    user: Actor = Staff, case_id: UUID = CaseId, pool: ConnectionPool = Pool
):
    return authoring.preview_case(pool, case_id, user)
