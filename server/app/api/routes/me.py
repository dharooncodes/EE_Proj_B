# Author:      Wajid Ali Saleem Chaudhry
# Description: /me — the caller's profile and stats. POST /me is the
#              only route usable before a profile exists.

from fastapi import APIRouter, Depends, Response
from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.deps import (
    current_identity,
    current_user,
    get_pool,
    limited,
    recent_password,
)
from app.api.errors import HttpError
from app.api.member_schemas import JoinOrg, UpdateProfile, UpdateSettings
from app.api.ratelimit import ACCOUNT_DELETES, JOIN_CODES
from app.api.schemas import CreateProfile, Profile, Stats
from app.auth.tokens import Identity
from app.db.users import create_player, find_stats
from app.domain.models import Actor
from app.services import members

router = APIRouter(prefix="/me")


# Create the caller's player profile on first login (201); a repeat
# call returns the existing profile (200), refreshing only its email
# from the token. Any role or org in the body is ignored — sign-up
# only ever makes players (S4).
@router.post("", response_model=Profile, status_code=201)
def create_profile(
    _body: CreateProfile,
    response: Response,
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Depends(get_pool),
):
    if identity.email is None:
        # Email sign-up is the only kind we offer; anything else is odd
        raise HttpError(401, "UNAUTHENTICATED", "Account has no email")
    user_id = identity.id
    with pool.connection() as conn:
        try:
            created = create_player(conn, user_id, identity.email)
        except pg_errors.ForeignKeyViolation as error:
            # The token outlived its account: it was deleted (S21)
            if error.diag.constraint_name != "users_id_fkey":
                raise
            raise HttpError(
                401, "ACCOUNT_DELETED", "This account has been deleted"
            ) from None
    if not created:
        response.status_code = 200
    return members.profile(pool, user_id)


# The caller's role and org, read from our table (S3)
@router.get("", response_model=Profile)
def read_profile(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.profile(pool, user.id)


# Set or clear the caller's display name
@router.patch("", response_model=Profile)
def update_profile(
    body: UpdateProfile,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.rename(pool, user, body.display_name or None)


# Change the caller's display settings; fields left out stay as they
# are. An unknown font is a 422 from the schema.
@router.patch("/settings", response_model=Profile)
def update_settings(
    body: UpdateSettings,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.update_settings(pool, user, body.ecg_enabled, body.font)


# Delete the caller's account for good (S21). Needs the password typed
# in the last 10 minutes (403 REAUTH_REQUIRED otherwise); the last
# internal admin gets 409 LAST_ADMIN.
@router.delete(
    "", status_code=204, dependencies=[Depends(limited(ACCOUNT_DELETES))]
)
def delete_me(
    _identity: Identity = Depends(recent_password),
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    members.delete_account(pool, user)


# Join a university with its join code (players only). Guesses are
# limited to 10 an hour per user (S16).
@router.post(
    "/org",
    response_model=Profile,
    dependencies=[Depends(limited(JOIN_CODES))],
)
def join_org(
    body: JoinOrg,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.join_org(pool, user, body.code)


# Leave the caller's university (players only)
@router.delete("/org", response_model=Profile)
def leave_org(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.leave_org(pool, user)


# Total score, streak and completed cases
@router.get("/stats", response_model=Stats)
def read_stats(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        return find_stats(conn, user.id)
