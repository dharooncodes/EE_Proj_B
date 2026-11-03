# Author:      Wajid Ali Saleem Chaudhry
# Description: FastAPI dependencies — the database pool, the caller's
#              verified identity (S2) and their profile, with role and
#              org read from our users table, never the token (S3).

import re
import time
from datetime import timedelta
from uuid import UUID

from fastapi import Depends, Request
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.auth.tokens import Identity, InvalidTokenError, TokenVerifier
from app.db.users import find_user, refresh_email, touch_activity
from app.domain.models import Actor
from app.services.clock import utc_now

# How often a profile's last_active_at is refreshed (S21)
ACTIVITY_GRANULARITY = timedelta(days=1)

# How recently the password must have been typed for actions that
# can't be undone, such as deleting the account
REAUTH_SECONDS = 600

# "Bearer <token>"; the scheme name is case-insensitive (RFC 7235)
BEARER = re.compile(r"^Bearer ([A-Za-z0-9._~+/=-]+)$", re.IGNORECASE)


# Pool created at startup (see app.main)
def get_pool(request: Request) -> ConnectionPool:
    return request.app.state.pool


# The caller's id and email from a valid bearer token, else 401 (S2)
def current_identity(request: Request) -> Identity:
    match = BEARER.match(request.headers.get("authorization", ""))
    if not match:
        raise HttpError(401, "UNAUTHENTICATED", "Log in first")
    verifier: TokenVerifier = request.app.state.verifier
    try:
        return verifier.verify_identity(match.group(1))
    except InvalidTokenError:
        # Same reply for expired, forged or malformed tokens
        raise HttpError(
            401, "UNAUTHENTICATED", "Invalid or expired token"
        ) from None


# The caller's user id from a valid bearer token, else 401 (S2)
def current_user_id(
    identity: Identity = Depends(current_identity),
) -> UUID:
    return identity.id


# The caller's profile (an Actor); 403 until POST /me created it. A
# changed login email is copied to the profile on the way, and the
# activity date is refreshed at most once a day (S21) — on the same
# connection, so most requests make no extra round trip.
def current_user(
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Depends(get_pool),
) -> Actor:
    with pool.connection() as conn:
        row = find_user(conn, identity.id)
        if row is None:
            raise HttpError(403, "PROFILE_REQUIRED", "Create a profile")
        if identity.email and identity.email != row["email"]:
            refresh_email(conn, identity.id, identity.email)
        if row["last_active_at"] < utc_now() - ACTIVITY_GRANULARITY:
            touch_activity(conn, identity.id)
    return Actor(row["id"], row["role"], row["organization_id"])


# The caller's identity if they typed their password in the last 10
# minutes, else 403 REAUTH_REQUIRED. 403 rather than 401: the session
# is fine, so the client must not sign the user out.
def recent_password(
    identity: Identity = Depends(current_identity),
) -> Identity:
    typed_at = identity.password_at
    if typed_at is None or time.time() - typed_at > REAUTH_SECONDS:
        raise HttpError(
            403, "REAUTH_REQUIRED", "Enter your password again to continue"
        )
    return identity


# Roles that write and review cases
STAFF_ROLES = ("author", "org_admin", "admin")


# The caller's profile if they author or review cases, else 403
def staff_user(user: Actor = Depends(current_user)) -> Actor:
    if user.role not in STAFF_ROLES:
        raise HttpError(403, "FORBIDDEN", "Authors and reviewers only")
    return user


# The caller's profile if they are an org admin, else 403
def org_admin_user(user: Actor = Depends(current_user)) -> Actor:
    if user.role != "org_admin":
        raise HttpError(403, "FORBIDDEN", "Organisation admins only")
    return user


# The caller's profile if they are an internal admin, else 403
def admin_user(user: Actor = Depends(current_user)) -> Actor:
    if user.role != "admin":
        raise HttpError(403, "FORBIDDEN", "Admins only")
    return user


# {user_id} / {member_id} from the path
def user_id_param(user_id: str) -> UUID:
    return _parse_id(user_id, "User")


# {org_id} from the path
def org_id_param(org_id: str) -> UUID:
    return _parse_id(org_id, "Organisation")


# Text to UUID; anything malformed is simply "not found" (not a 422),
# so a bad id looks exactly like a missing one
def _parse_id(raw: str, what: str) -> UUID:
    try:
        return UUID(raw)
    except ValueError:
        raise not_found(what) from None


# {case_id} from the path
def case_id_param(case_id: str) -> UUID:
    return _parse_id(case_id, "Case")


# {session_id} from the path
def session_id_param(session_id: str) -> UUID:
    return _parse_id(session_id, "Session")


# {note_id} from the path
def note_id_param(note_id: str) -> UUID:
    return _parse_id(note_id, "Note")
