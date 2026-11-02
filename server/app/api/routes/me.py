# Author:      Wajid Ali Saleem Chaudhry
# Description: /me — the caller's profile and stats. POST /me is the
#              only route usable before a profile exists.

from fastapi import APIRouter, Depends, Response
from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.deps import current_identity, current_user, get_pool
from app.api.errors import HttpError
from app.api.schemas import CreateProfile, Profile, Stats
from app.auth.tokens import Identity
from app.db.users import create_player, find_stats, find_user
from app.domain.models import Actor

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
        except pg_errors.ForeignKeyViolation:
            # The token's account no longer exists in Supabase Auth
            raise HttpError(
                401, "UNAUTHENTICATED", "Account not found"
            ) from None
        profile = find_user(conn, user_id)
    if not created:
        response.status_code = 200
    return profile


# The caller's role and org, read from our table (S3)
@router.get("", response_model=Profile)
def read_profile(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        return find_user(conn, user.id)


# Total score, streak and completed cases
@router.get("/stats", response_model=Stats)
def read_stats(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    with pool.connection() as conn:
        return find_stats(conn, user.id)
