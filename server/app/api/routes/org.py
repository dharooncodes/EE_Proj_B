# Author:      Wajid Ali Saleem Chaudhry
# Description: /org — a university's admin managing their own org:
#              its join code, leaderboard switch and members. Members
#              of other orgs are the same 404 as missing ones (S5).

from uuid import UUID

from fastapi import APIRouter, Depends, Response
from psycopg_pool import ConnectionPool

from app.api.deps import get_pool, org_admin_user, user_id_param
from app.api.leaderboard_schemas import SetLeaderboard
from app.api.member_schemas import Member, OrgView, SetMemberRole
from app.domain.models import Actor
from app.services import leaderboard, members

router = APIRouter(prefix="/org")

OrgAdmin = Depends(org_admin_user)
Pool = Depends(get_pool)
MemberId = Depends(user_id_param)


# The org with its join code and member counts
@router.get("", response_model=OrgView)
def read_org(user: Actor = OrgAdmin, pool: ConnectionPool = Pool):
    return members.own_org(pool, user)


# Replace the join code; the old one stops working at once
@router.post("/join-code", response_model=OrgView)
def rotate_join_code(user: Actor = OrgAdmin, pool: ConnectionPool = Pool):
    return members.rotate_code(pool, user)


# Turn the university's class leaderboard on or off (audited)
@router.put("/leaderboard", response_model=OrgView)
def set_leaderboard(
    body: SetLeaderboard,
    user: Actor = OrgAdmin,
    pool: ConnectionPool = Pool,
):
    return leaderboard.set_org_enabled(pool, user, body.enabled)


# Everyone in the org, by name
@router.get("/members", response_model=list[Member])
def list_members(user: Actor = OrgAdmin, pool: ConnectionPool = Pool):
    return members.members(pool, user)


# Make a member a player or an author
@router.patch("/members/{user_id}", response_model=Member)
def set_member_role(
    body: SetMemberRole,
    user: Actor = OrgAdmin,
    member_id: UUID = MemberId,
    pool: ConnectionPool = Pool,
):
    return members.set_member_role(pool, user, member_id, body.role)


# Remove a member; they become a player with no org (204)
@router.delete("/members/{user_id}", status_code=204)
def remove_member(
    user: Actor = OrgAdmin,
    member_id: UUID = MemberId,
    pool: ConnectionPool = Pool,
):
    members.remove_member(pool, user, member_id)
    return Response(status_code=204)
