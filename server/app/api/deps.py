# Author:      Wajid Ali Saleem Chaudhry
# Description: FastAPI dependencies — the database pool, the caller's
#              verified identity (S2) and their profile, with role and
#              org read from our users table, never the token (S3).

import time
from datetime import timedelta
from uuid import UUID

from fastapi import Depends, Request
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found, rate_limited
from app.api.ratelimit import SIGNED_IN, WRITES, Limit, RateLimiter
from app.api.security import BEARER, IDENTITY_KEY
from app.auth.tokens import Identity
from app.db.users import (
    account_exists,
    find_user,
    refresh_email,
    touch_activity,
)
from app.domain.membership import MFA_REQUIRED_ROLES
from app.domain.models import Actor
from app.domain.reports import HANDLER_ROLES
from app.domain.terms import needs_acceptance
from app.services.clock import utc_now

# How often a profile's last_active_at is refreshed (S21)
ACTIVITY_GRANULARITY = timedelta(days=1)

# How recently the password must have been typed for sensitive
# actions, such as deleting an account or making someone an admin
REAUTH_SECONDS = 600


# Pool created at startup (see app.main)
def get_pool(request: Request) -> ConnectionPool:
    return request.app.state.pool


# Methods that change something; limited more tightly (S16)
WRITE_METHODS = ("POST", "PUT", "PATCH", "DELETE")


# The app's rate limiter (see app.main)
def get_limiter(request: Request) -> RateLimiter:
    return request.app.state.limiter


# Count one request against a limit; 429 RATE_LIMITED when over
def _check(limiter: RateLimiter, limit: Limit, key: str) -> None:
    retry_after = limiter.hit(limit, key)
    if retry_after is not None:
        raise rate_limited(retry_after)


# The caller's key for per-user limits. Password-only (aal1) calls
# count apart from aal2 ones, so someone who has just the password of an
# enrolled account cannot use up its owner's allowance (M4)
def _bucket(identity: Identity) -> str:
    return f"{identity.id}:{identity.aal}"


# The caller's id and email from a valid bearer token, else 401 (S2).
# The token was verified once, by the rate-limit middleware, which
# also counted a missing or bad one against the IP; a valid one counts
# against the user's own limits here (S16).
def current_identity(request: Request) -> Identity:
    identity = request.scope.get("state", {}).get(IDENTITY_KEY)
    if identity is None:
        # Same reply for missing, expired, forged or malformed tokens
        has_bearer = BEARER.match(request.headers.get("authorization", ""))
        message = "Invalid or expired token" if has_bearer else "Log in first"
        raise HttpError(401, "UNAUTHENTICATED", message)
    limiter = get_limiter(request)
    user = _bucket(identity)
    _check(limiter, SIGNED_IN, user)
    if request.method in WRITE_METHODS:
        _check(limiter, WRITES, user)
    return identity


# Dependency counting the caller against an extra per-user limit
def limited(limit: Limit):
    # Count this request for the verified caller
    def check(
        request: Request,
        identity: Identity = Depends(current_identity),
    ) -> None:
        _check(get_limiter(request), limit, _bucket(identity))

    return check


# The caller's user id from a valid bearer token, else 401 (S2)
def current_user_id(
    identity: Identity = Depends(current_identity),
) -> UUID:
    return identity.id


# Second step for the account in row (M4). An account with a verified
# authenticator needs an aal2 session; an admin or org admin needs both,
# so a token from before a reset can't keep that access. 403 rather than
# 401, so the client asks for the code instead of signing out.
def require_second_step(identity: Identity, row: dict) -> None:
    required = row["role"] in MFA_REQUIRED_ROLES
    if identity.aal == "aal2" and (row["mfa_enrolled"] or not required):
        return
    if row["mfa_enrolled"]:
        raise HttpError(
            403, "MFA_REQUIRED", "Enter your authenticator code to continue"
        )
    if required:
        raise HttpError(
            403,
            "MFA_SETUP_REQUIRED",
            "Your account must use two-step sign-in, because it can see"
            " other people's data",
        )


# The caller's users row; 403 until POST /me created it. A changed
# login email is copied to the profile on the way, and the activity
# date is refreshed at most once a day (S21) — on the same connection,
# so most requests make no extra round trip.
def _signed_in_row(identity: Identity, pool: ConnectionPool) -> dict:
    with pool.connection() as conn:
        row = find_user(conn, identity.id)
        if row is None:
            # A token can outlive its account by up to an hour (S21):
            # tell the client to sign out, not to finish signing up
            if not account_exists(conn, identity.id):
                raise HttpError(
                    401, "ACCOUNT_DELETED", "This account has been deleted"
                )
            raise HttpError(403, "PROFILE_REQUIRED", "Create a profile")
        require_second_step(identity, row)
        if identity.email and identity.email != row["email"]:
            refresh_email(conn, identity.id, identity.email)
        if row["last_active_at"] < utc_now() - ACTIVITY_GRANULARITY:
            touch_activity(conn, identity.id, ACTIVITY_GRANULARITY)
    return row


# The caller's profile (an Actor), for routes usable whatever terms
# they last accepted: reading the profile, accepting again, and the
# data export and account deletion someone who won't accept still has
# a right to (L1)
def current_user_any_terms(
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Depends(get_pool),
) -> Actor:
    row = _signed_in_row(identity, pool)
    return Actor(row["id"], row["role"], row["organization_id"])


# The caller's profile (an Actor), once they accepted the current terms
# and minimum age; 403 TERMS_OUTDATED until then (L1)
def current_user(
    request: Request,
    identity: Identity = Depends(current_identity),
    pool: ConnectionPool = Depends(get_pool),
) -> Actor:
    row = _signed_in_row(identity, pool)
    if needs_acceptance(
        row["terms_version"],
        row["confirmed_min_age"],
        request.app.state.min_age,
    ):
        raise HttpError(
            403,
            "TERMS_OUTDATED",
            "The terms have changed. Accept them to continue",
        )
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


# The caller's profile if they handle case reports (H5), else 403
def report_handler(user: Actor = Depends(current_user)) -> Actor:
    if user.role not in HANDLER_ROLES:
        raise HttpError(403, "FORBIDDEN", "Admins only")
    return user


# {report_id} from the path
def report_id_param(report_id: str) -> UUID:
    return _parse_id(report_id, "Report")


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
