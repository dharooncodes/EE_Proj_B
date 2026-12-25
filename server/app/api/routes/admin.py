# Author:      Wajid Ali Saleem Chaudhry
# Description: /admin — the internal team's command centre: platform
#              counts, provisioning universities, and every user's
#              role and org, retention periods, and the audit log.
#              Internal admins only.

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from psycopg_pool import ConnectionPool

from app.api.audit_schemas import AuditGroup, AuditPage
from app.api.deps import (
    admin_user,
    current_identity,
    get_pool,
    limited,
    org_id_param,
    recent_password,
    user_id_param,
)
from app.api.member_schemas import (
    CreateOrg,
    MfaReset,
    OrgDetail,
    OrgListItem,
    PageNumber,
    PlaceUser,
    PlatformStats,
    SetRetention,
    UserPage,
)
from app.api.ratelimit import ORG_EXPORTS
from app.api.schemas import NO_NUL, Profile
from app.api.tenant_schemas import DeleteOrg, OrgDeleted, OrgExport
from app.auth.tokens import Identity
from app.domain.membership import MFA_REQUIRED_ROLES
from app.domain.models import Actor
from app.services import audit, members, tenants

router = APIRouter(prefix="/admin")

Admin = Depends(admin_user)
Pool = Depends(get_pool)


# Orgs, users by role, cases by status, attempts in progress
@router.get("/stats", response_model=PlatformStats)
def read_stats(_user: Actor = Admin, pool: ConnectionPool = Pool):
    return members.stats(pool)


# Every organisation with its member count
@router.get("/orgs", response_model=list[OrgListItem])
def list_orgs(_user: Actor = Admin, pool: ConnectionPool = Pool):
    return members.orgs(pool)


# Provision a university, optionally with its first org admin (201).
# Naming one needs the password entered in the last 10 minutes.
@router.post("/orgs", response_model=OrgDetail, status_code=201)
def create_org(
    body: CreateOrg,
    user: Actor = Admin,
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Pool,
):
    if body.org_admin_email:
        recent_password(identity)
    org_id = members.create_org(pool, user, body.name, body.org_admin_email)
    return members.org_detail(pool, org_id)


# One organisation with its members
@router.get("/orgs/{org_id}", response_model=OrgDetail)
def read_org(
    _user: Actor = Admin,
    org_id: UUID = Depends(org_id_param),
    pool: ConnectionPool = Pool,
):
    return members.org_detail(pool, org_id)


# Set or reset a university's idle-account deletion period (H7,
# decision 33); the internal org gets 409 PROTECTED_ORG
@router.put("/orgs/{org_id}/retention", response_model=OrgDetail)
def set_retention(
    body: SetRetention,
    user: Actor = Admin,
    org_id: UUID = Depends(org_id_param),
    pool: ConnectionPool = Pool,
):
    return members.set_retention(pool, user, org_id, body.idle_days)


# Everything held for a university as a JSON download, to hand back
# at contract end (H2); 10 an hour per admin. Needs the password
# entered in the last 10 minutes.
@router.get(
    "/orgs/{org_id}/export",
    response_model=OrgExport,
    dependencies=[Depends(limited(ORG_EXPORTS))],
)
def export_org(
    response: Response,
    user: Actor = Admin,
    _identity: Identity = Depends(recent_password),
    org_id: UUID = Depends(org_id_param),
    pool: ConnectionPool = Pool,
):
    data = tenants.export_org(pool, org_id, user.id)
    day = data["exported_at"].date().isoformat()
    response.headers["Content-Disposition"] = (
        f'attachment; filename="org-export-{org_id}-{day}.json"'
    )
    return data


# Delete a university with its cases and every member's account (H2,
# decision 1). Needs its exact name typed and the password entered in
# the last 10 minutes; the internal org gets 409 PROTECTED_ORG.
@router.delete("/orgs/{org_id}", response_model=OrgDeleted)
def delete_org(
    body: DeleteOrg,
    _identity: Identity = Depends(recent_password),
    user: Actor = Admin,
    org_id: UUID = Depends(org_id_param),
    pool: ConnectionPool = Pool,
):
    return tenants.delete_org(pool, user, org_id, body.confirm_name)


# Users whose email or name contains q, 25 to a page
@router.get("/users", response_model=UserPage)
def list_users(
    _user: Actor = Admin,
    pool: ConnectionPool = Pool,
    q: str | None = Query(default=None, max_length=100, pattern=NO_NUL),
    page: PageNumber = 1,
):
    return members.users(pool, q.strip() if q else None, page)


# Put a user in any role and org the rules allow. Making an admin or
# org admin needs the password entered in the last 10 minutes.
@router.patch("/users/{user_id}", response_model=Profile)
def place_user(
    body: PlaceUser,
    user: Actor = Admin,
    identity: Identity = Depends(current_identity),
    target_id: UUID = Depends(user_id_param),
    pool: ConnectionPool = Pool,
):
    if body.role in MFA_REQUIRED_ROLES:
        recent_password(identity)
    return members.place_user(
        pool, user, target_id, body.role, body.organization_id
    )


# Remove someone's authenticators and end their sessions (M4). Needs
# the admin's password entered in the last 10 minutes.
@router.post("/users/{user_id}/mfa-reset", response_model=MfaReset)
def reset_mfa(
    _identity: Identity = Depends(recent_password),
    user: Actor = Admin,
    target_id: UUID = Depends(user_id_param),
    pool: ConnectionPool = Pool,
):
    return members.reset_mfa(pool, user, target_id)


# Audit rows newest first, 50 to a page, optionally one action group
# and one org (H3, decision 14: internal admins only)
@router.get("/audit", response_model=AuditPage)
def list_audit(
    _user: Actor = Admin,
    pool: ConnectionPool = Pool,
    group: AuditGroup | None = None,
    org: UUID | None = None,
    page: PageNumber = 1,
):
    return audit.events(pool, group, org, page)
