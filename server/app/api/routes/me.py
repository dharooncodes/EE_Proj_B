# Author:      Wajid Ali Saleem Chaudhry
# Description: /me — the caller's profile and stats. POST /me is the
#              only route usable before a profile exists.

from fastapi import APIRouter, Depends, Request, Response
from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool
from starlette.concurrency import run_in_threadpool

from app.api.deps import (
    current_identity,
    current_user,
    current_user_any_terms,
    get_pool,
    limited,
    recent_password,
    require_second_step,
)
from app.api.errors import HttpError
from app.api.export_schemas import DataExport
from app.api.member_schemas import (
    JoinOrg,
    UpdateProfile,
    UpdatePronouns,
    UpdateSettings,
)
from app.api.ratelimit import (
    ACCOUNT_DELETES,
    AVATAR_UPLOADS,
    DATA_EXPORTS,
    JOIN_CODES,
)
from app.api.schemas import AcceptTerms, CreateProfile, Profile, Stats
from app.auth.tokens import Identity
from app.db.users import (
    accept_terms,
    create_player,
    find_stats,
    find_user,
)
from app.domain.age import check_age_confirmed
from app.domain.models import Actor
from app.domain.terms import check_terms_version, needs_acceptance
from app.services import export, members

router = APIRouter(prefix="/me")


# The caller's profile, saying whether they must accept the terms again
# and at what minimum age
def _profile(pool: ConnectionPool, user_id, request: Request) -> dict:
    profile = members.profile(pool, user_id)
    min_age = request.app.state.min_age
    profile["min_age"] = min_age
    profile["needs_terms_acceptance"] = needs_acceptance(
        profile["terms_version"], profile["confirmed_min_age"], min_age
    )
    return profile


# Create the caller's player profile on first login (201); a repeat
# call returns the existing profile (200), refreshing only its email
# from the token. Any role or org in the body is ignored — sign-up
# only ever makes players (S4).
@router.post("", response_model=Profile, status_code=201)
def create_profile(
    body: CreateProfile,
    request: Request,
    response: Response,
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Depends(get_pool),
):
    if identity.email is None:
        # Email sign-up is the only kind we offer; anything else is odd
        raise HttpError(401, "UNAUTHENTICATED", "Account has no email")
    check_terms_version(body.terms_version)
    check_age_confirmed(body.confirmed_min_age, request.app.state.min_age)
    user_id = identity.id
    with pool.connection() as conn:
        # A repeat call returns the profile, so it needs the code too
        existing = find_user(conn, user_id)
        if existing is not None:
            require_second_step(identity, existing)
        try:
            created = create_player(
                conn,
                user_id,
                identity.email,
                body.confirmed_min_age,
                body.terms_version,
            )
        except pg_errors.ForeignKeyViolation as error:
            # The token outlived its account: it was deleted (S21)
            if error.diag.constraint_name != "users_id_fkey":
                raise
            raise HttpError(
                401, "ACCOUNT_DELETED", "This account has been deleted"
            ) from None
    if not created:
        response.status_code = 200
    return _profile(pool, user_id, request)


# The caller's role and org, read from our table (S3). Works on old
# terms too: needsTermsAcceptance tells the client to ask again (L1).
@router.get("", response_model=Profile)
def read_profile(
    request: Request,
    user: Actor = Depends(current_user_any_terms),
    pool: ConnectionPool = Depends(get_pool),
):
    return _profile(pool, user.id, request)


# Accept the current terms and confirm the minimum age again (L1); a
# new history row is kept, the old ones stay. Nothing is written when
# nothing is owed, so repeats can't grow the history.
@router.post("/accept-terms", response_model=Profile)
def accept_current_terms(
    body: AcceptTerms,
    request: Request,
    user: Actor = Depends(current_user_any_terms),
    pool: ConnectionPool = Depends(get_pool),
):
    check_terms_version(body.terms_version)
    check_age_confirmed(body.confirmed_min_age, request.app.state.min_age)
    profile = _profile(pool, user.id, request)
    if not profile["needs_terms_acceptance"]:
        return profile
    with pool.connection() as conn:
        accept_terms(conn, user.id, body.terms_version, body.confirmed_min_age)
    return _profile(pool, user.id, request)


# Set or clear the caller's display name
@router.patch("", response_model=Profile)
def update_profile(
    body: UpdateProfile,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.rename(pool, user, body.display_name or None)


# Set or clear the caller's pronouns (blank or null clears them)
@router.patch("/pronouns", response_model=Profile)
def update_pronouns(
    body: UpdatePronouns,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.set_pronouns(pool, user, body.pronouns or None)


# Upload the caller's profile picture as the raw image body. The real
# type comes from the bytes, not the Content-Type header; anything but
# a PNG, JPEG or WebP up to 96 KB and 512 px a side is refused (400 /
# 413). It is stored re-encoded as a WebP of at most 256 px (M8).
@router.put(
    "/avatar",
    response_model=Profile,
    dependencies=[Depends(limited(AVATAR_UPLOADS))],
)
async def upload_avatar(
    request: Request,
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    data = await request.body()
    # The database work is blocking; keep it off the event loop
    return await run_in_threadpool(members.save_avatar, pool, user, data)


# The caller's profile picture, served with its checked type. The
# global API headers (SecurityHeaders) add nosniff, a no-load CSP and
# no-store, so a browser can only ever treat it as that image.
@router.get("/avatar", responses={200: {"content": {"image/webp": {}}}})
def read_avatar(
    user: Actor = Depends(current_user_any_terms),
    pool: ConnectionPool = Depends(get_pool),
):
    found = members.avatar(pool, user)
    return Response(
        content=bytes(found["data"]),
        media_type=found["content_type"],
        headers={"Content-Disposition": "inline"},
    )


# Remove the caller's profile picture
@router.delete("/avatar", response_model=Profile)
def delete_avatar(
    user: Actor = Depends(current_user),
    pool: ConnectionPool = Depends(get_pool),
):
    return members.remove_avatar(pool, user)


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
    user: Actor = Depends(current_user_any_terms),
    pool: ConnectionPool = Depends(get_pool),
):
    members.delete_account(pool, user)


# Everything stored about the caller as a JSON download (H1, GDPR
# Art. 15 and 20), limited to 5 an hour per user
@router.get(
    "/export",
    response_model=DataExport,
    dependencies=[Depends(limited(DATA_EXPORTS))],
)
def export_me(
    response: Response,
    user: Actor = Depends(current_user_any_terms),
    pool: ConnectionPool = Depends(get_pool),
):
    data = export.export_data(pool, user.id)
    day = data["exported_at"].date().isoformat()
    response.headers["Content-Disposition"] = (
        f'attachment; filename="diagnosis-unknown-data-{day}.json"'
    )
    return data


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
