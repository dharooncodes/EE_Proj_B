# Author:      Wajid Ali Saleem Chaudhry
# Description: /admin — the internal team's command centre: platform
#              counts, provisioning universities, and every user's
#              role and org. Internal admins only.

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from psycopg_pool import ConnectionPool

from app.api.deps import admin_user, get_pool, org_id_param, user_id_param
from app.api.member_schemas import (
    CreateOrg,
    OrgDetail,
    OrgListItem,
    PageNumber,
    PlaceUser,
    PlatformStats,
    UserPage,
)
from app.api.schemas import Profile
from app.domain.models import Actor
from app.services import members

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


# Provision a university, optionally with its first org admin (201)
@router.post("/orgs", response_model=OrgDetail, status_code=201)
def create_org(
    body: CreateOrg, user: Actor = Admin, pool: ConnectionPool = Pool
):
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


# Users whose email or name contains q, 25 to a page
@router.get("/users", response_model=UserPage)
def list_users(
    _user: Actor = Admin,
    pool: ConnectionPool = Pool,
    q: str | None = Query(default=None, max_length=100),
    page: PageNumber = 1,
):
    return members.users(pool, q.strip() if q else None, page)


# Put a user in any role and org the rules allow
@router.patch("/users/{user_id}", response_model=Profile)
def place_user(
    body: PlaceUser,
    user: Actor = Admin,
    target_id: UUID = Depends(user_id_param),
    pool: ConnectionPool = Pool,
):
    return members.place_user(
        pool, user, target_id, body.role, body.organization_id
    )
