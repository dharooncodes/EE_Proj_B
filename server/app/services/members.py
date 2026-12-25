# Author:      Wajid Ali Saleem Chaudhry
# Description: Membership flows — profiles, joining and leaving with
#              a code, org admins managing their members, internal
#              admins managing orgs and users. Each role or org change
#              is checked by the domain rules and audited (S4).

from uuid import UUID

from psycopg import Connection
from psycopg import errors as pg_errors
from psycopg_pool import ConnectionPool

from app.api.errors import HttpError, not_found
from app.db import audit
from app.db import members as db
from app.db.pool import transaction
from app.db.tenants import (
    MISSING_ORG_STATE,
    NOT_ADMIN_STATE,
    PROTECTED_ORG_STATE,
)
from app.db.users import (
    MFA_NOT_SET_UP_STATE,
    MISSING_USER_STATE,
    SELF_RESET_STATE,
    mfa_enrolled,
)
from app.db.users import delete_account as delete_account_rows
from app.db.users import reset_mfa as reset_mfa_rows
from app.domain.audit import role_change_summary
from app.domain.avatars import check_avatar
from app.domain.errors import DomainError
from app.domain.membership import (
    MFA_REQUIRED_ROLES,
    RANK,
    change_role,
    format_join_code,
    join,
    leave,
    new_join_code,
    normalize_join_code,
)
from app.domain.models import Actor, Org, RoleChange
from app.services.clock import utc_now

USERS_PAGE_SIZE = 25

# SQLSTATE app_private.delete_account raises for the last internal admin
LAST_ADMIN_STATE = "DU001"
LAST_ADMIN_MESSAGE = (
    "You're the only internal admin. Make another user an internal"
    " admin before deleting your account."
)
# Fresh codes tried before giving up; a clash is ~1 in 10^11 per try
CODE_ATTEMPTS = 3

# --- Helpers ---


# A users row as an Actor
def _actor(row: dict) -> Actor:
    return Actor(row["id"], row["role"], row["organization_id"])


# The org with this id as membership rules see it, or a 400
def _org(conn: Connection, org_id: UUID | None) -> Org | None:
    if org_id is None:
        return None
    row = db.find_org_type(conn, org_id)
    if row is None:
        raise HttpError(400, "INVALID_INPUT", "organizationId: unknown")
    return Org(row["id"], row["type"])


# An org row as the API shows it: the code with its dash
def _org_view(row: dict) -> dict:
    code = row["join_code"]
    return row | {"join_code": format_join_code(code) if code else None}


# Apply change (unless None) to the locked target
def _apply(conn: Connection, change: RoleChange | None) -> None:
    if change is None:
        return
    db.save_role_change(conn, change)
    summary = role_change_summary(change)
    if summary is not None:
        audit.record(
            conn,
            change.changed_by,
            "member.role_change",
            "user",
            change.user_id,
            change.to_org_id or change.from_org_id,
            summary,
        )


# Run write(code) with fresh codes until one isn't taken
def _with_new_code(conn: Connection, write) -> str:
    for _ in range(CODE_ATTEMPTS):
        code = new_join_code()
        try:
            with conn.transaction():
                write(code)
            return code
        except pg_errors.UniqueViolation as error:
            if "join_code" not in str(error):
                raise
    raise HttpError(503, "TRY_AGAIN", "Could not make a join code")


# --- Profile ---


# The caller's profile with their org
def profile(pool: ConnectionPool, user_id: UUID) -> dict:
    with pool.connection() as conn:
        return db.find_profile(conn, user_id)


# Set or clear the caller's display name
def rename(pool: ConnectionPool, user: Actor, name: str | None) -> dict:
    with transaction(pool) as conn:
        db.set_display_name(conn, user.id, name)
        return db.find_profile(conn, user.id)


# Set or clear the caller's pronouns
def set_pronouns(
    pool: ConnectionPool, user: Actor, pronouns: str | None
) -> dict:
    with transaction(pool) as conn:
        db.set_pronouns(conn, user.id, pronouns)
        return db.find_profile(conn, user.id)


# Store the caller's profile picture after checking it really is a
# small PNG, JPEG or WebP and re-encoding it; returns the profile
def save_avatar(pool: ConnectionPool, user: Actor, data: bytes) -> dict:
    content_type, clean = check_avatar(data)
    with transaction(pool) as conn:
        db.save_avatar(conn, user.id, content_type, clean)
        return db.find_profile(conn, user.id)


# The caller's profile picture, or a 404 when they have none
def avatar(pool: ConnectionPool, user: Actor) -> dict:
    with pool.connection() as conn:
        found = db.find_avatar(conn, user.id)
    if found is None:
        raise not_found("Picture")
    return found


# Remove the caller's profile picture (back to initials)
def remove_avatar(pool: ConnectionPool, user: Actor) -> dict:
    with transaction(pool) as conn:
        db.delete_avatar(conn, user.id)
        return db.find_profile(conn, user.id)


# Change the caller's display settings (None = leave as it is)
def update_settings(
    pool: ConnectionPool,
    user: Actor,
    ecg_enabled: bool | None,
    font: str | None,
) -> dict:
    with transaction(pool) as conn:
        db.set_settings(conn, user.id, ecg_enabled, font)
        return db.find_profile(conn, user.id)


# Join the university whose code was typed. A code that can't exist
# and one nobody uses get the same reply, so codes can't be probed.
def join_org(pool: ConnectionPool, user: Actor, typed: str) -> dict:
    code = normalize_join_code(typed)
    with transaction(pool) as conn:
        org = db.find_org_by_code(conn, code) if code else None
        if org is None:
            raise HttpError(
                404, "INVALID_CODE", "That code doesn't match a university"
            )
        me = _actor(db.lock_user(conn, user.id))
        _apply(conn, join(me, Org(org["id"], org["type"]), utc_now()))
        return db.find_profile(conn, user.id)


# Leave the caller's org (players only)
def leave_org(pool: ConnectionPool, user: Actor) -> dict:
    with transaction(pool) as conn:
        me = _actor(db.lock_user(conn, user.id))
        _apply(conn, leave(me, utc_now()))
        return db.find_profile(conn, user.id)


# --- Org admins: their own org ---


# The org admin's org with its join code and member counts
def own_org(pool: ConnectionPool, user: Actor) -> dict:
    with pool.connection() as conn:
        return _org_view(db.find_org(conn, user.organization_id))


# Replace the org's join code; the old one stops working at once
def rotate_code(pool: ConnectionPool, user: Actor) -> dict:
    org_id = user.organization_id
    with transaction(pool) as conn:
        _with_new_code(conn, lambda code: db.set_join_code(conn, org_id, code))
        # Never the code itself: an old code in the log could be misread
        audit.record(
            conn,
            user.id,
            "org.rotate_code",
            "organization",
            org_id,
            org_id,
            {},
        )
        return _org_view(db.find_org(conn, org_id))


# Members of the caller's org
def members(pool: ConnectionPool, user: Actor) -> list[dict]:
    with pool.connection() as conn:
        return db.list_members(conn, user.organization_id)


# The locked member of org_id, or the same 404 as a missing user
def _lock_member(
    conn: Connection, member_id: UUID, org_id: UUID | None
) -> Actor:
    row = db.lock_user(conn, member_id)
    if row is None or (org_id is not None and row["organization_id"] != org_id):
        raise not_found("Member")
    return _actor(row)


# Make a member of the caller's org a player or an author
def set_member_role(
    pool: ConnectionPool, user: Actor, member_id: UUID, role: str
) -> dict:
    with transaction(pool) as conn:
        target = _lock_member(conn, member_id, user.organization_id)
        to_org = _org(conn, user.organization_id)
        _apply(conn, change_role(user, target, role, to_org, utc_now()))
        (member,) = db.list_members(conn, user.organization_id, member_id)
        return member


# Remove a member from the caller's org (they become a player)
def remove_member(pool: ConnectionPool, user: Actor, member_id: UUID) -> None:
    with transaction(pool) as conn:
        target = _lock_member(conn, member_id, user.organization_id)
        _apply(conn, change_role(user, target, "player", None, utc_now()))


# --- Internal admins ---


# Platform-wide counts for the command centre
def stats(pool: ConnectionPool) -> dict:
    with pool.connection() as conn:
        return db.platform_stats(conn)


# Every org with its member count
def orgs(pool: ConnectionPool) -> list[dict]:
    with pool.connection() as conn:
        return [_org_view(row) for row in db.list_orgs(conn)]


# One org with its counts and members, or 404
def org_detail(pool: ConnectionPool, org_id: UUID) -> dict:
    with pool.connection() as conn:
        row = db.find_org(conn, org_id)
        if row is None:
            raise not_found("Organisation")
        return _org_view(row) | {"members": db.list_members(conn, org_id)}


# Raise if role needs two-step sign-in and the account has none, unless
# it already holds that role or a higher one: otherwise their password
# alone could set up the first authenticator on that account (M4, H20)
def _require_enrolled(conn: Connection, target: Actor, role: str) -> None:
    if (
        role in MFA_REQUIRED_ROLES
        and RANK[target.role] < RANK[role]
        and not mfa_enrolled(conn, target.id)
    ):
        raise DomainError(
            "MFA_SETUP_FIRST",
            "They must set up two-step sign-in before they can be an admin"
            " or org admin",
        )


# Provision a university with a join code, optionally making an
# existing account with no org (found by email) its first org admin
def create_org(
    pool: ConnectionPool, user: Actor, name: str, admin_email: str | None
) -> UUID:
    with transaction(pool) as conn:
        try:
            with conn.transaction():
                org_id = None

                # Insert under the given code (retried on a clash)
                def insert(code: str) -> None:
                    nonlocal org_id
                    org_id = db.insert_university(conn, name, code)

                _with_new_code(conn, insert)
        except pg_errors.UniqueViolation:
            raise HttpError(
                409, "ORG_EXISTS", "An organisation has that name"
            ) from None
        audit.record(
            conn,
            user.id,
            "org.create",
            "organization",
            org_id,
            org_id,
            {"name": name},
        )
        if admin_email:
            found = db.find_users_by_email(conn, admin_email)
            if not found:
                raise HttpError(
                    404, "EMAIL_NOT_FOUND", "No account has that email"
                )
            if len(found) > 1:
                raise HttpError(
                    409,
                    "EMAIL_AMBIGUOUS",
                    "More than one account has that email; place the"
                    " org admin from the user list instead",
                )
            target = _lock_member(conn, found[0]["id"], None)
            # Demoting an admin here would skip the last-admin guard in
            # place_user (H15); the whole org is rolled back
            if target.role == "admin":
                raise DomainError(
                    "ADMIN_ACCOUNT",
                    "That account is an internal admin; change their role"
                    " from the user list instead",
                )
            # Moving them would quietly take them from their current org,
            # perhaps its only org admin
            if target.organization_id is not None:
                raise DomainError(
                    "ALREADY_IN_ORG",
                    "That account already belongs to an organisation."
                    " Create the university without an org admin, then move"
                    " them from the user list.",
                )
            _require_enrolled(conn, target, "org_admin")
            to_org = Org(org_id, "university")
            _apply(
                conn, change_role(user, target, "org_admin", to_org, utc_now())
            )
        return org_id


# A page of users matching query (email or name)
def users(pool: ConnectionPool, query: str | None, page: int) -> dict:
    with pool.connection() as conn:
        rows, total = db.search_users(
            conn, query, USERS_PAGE_SIZE, (page - 1) * USERS_PAGE_SIZE
        )
    return {
        "users": rows,
        "total": total,
        "page": page,
        "page_size": USERS_PAGE_SIZE,
    }


# Place any user in any role and org the rules allow. Never leaves the
# platform without an internal admin: the admin lock (taken before any
# row lock, the same order as account deletion) makes two admins
# demoting each other at once run one after the other.
def place_user(
    pool: ConnectionPool,
    user: Actor,
    target_id: UUID,
    role: str,
    org_id: UUID | None,
) -> dict:
    with transaction(pool) as conn:
        conn.execute("select app_private.lock_admins()")
        target = _lock_member(conn, target_id, None)
        to_org = _org(conn, org_id)
        # The role rules answer first (e.g. no changing yourself)
        change = change_role(user, target, role, to_org, utc_now())
        if (
            target.role == "admin"
            and role != "admin"
            and db.count_other_admins(conn, target_id) == 0
        ):
            raise DomainError(
                "LAST_ADMIN", "The platform needs at least one internal admin"
            )
        _require_enrolled(conn, target, role)
        _apply(conn, change)
        return db.find_profile(conn, target_id)


# Remove someone's authenticators and sign them out so they can set up
# again (M4); returns what was removed
def reset_mfa(pool: ConnectionPool, user: Actor, target_id: UUID) -> dict:
    try:
        with transaction(pool) as conn:
            return reset_mfa_rows(conn, target_id, user.id)
    except pg_errors.Error as error:
        # The function checks everything; map its refusals
        if error.sqlstate == SELF_RESET_STATE:
            raise DomainError(
                "CANT_RESET_SELF",
                "You can't reset your own two-step sign-in",
            ) from None
        if error.sqlstate == MFA_NOT_SET_UP_STATE:
            raise DomainError(
                "MFA_NOT_SET_UP",
                "They don't have two-step sign-in set up",
            ) from None
        if error.sqlstate == MISSING_USER_STATE:
            raise not_found("User") from None
        if error.sqlstate == NOT_ADMIN_STATE:
            raise HttpError(403, "FORBIDDEN", "Internal admins only") from None
        raise


# Set or clear a university's idle period (H7, decision 33); returns
# the org's detail
def set_retention(
    pool: ConnectionPool, user: Actor, org_id: UUID, days: int | None
) -> dict:
    try:
        with transaction(pool) as conn:
            db.set_org_retention(conn, org_id, user.id, days)
    except pg_errors.Error as error:
        # The function re-checks everything; map its refusals
        if error.sqlstate == PROTECTED_ORG_STATE:
            raise DomainError(
                "PROTECTED_ORG",
                "The internal organisation uses the platform default",
            ) from None
        if error.sqlstate == MISSING_ORG_STATE:
            raise not_found("Organisation") from None
        if error.sqlstate == NOT_ADMIN_STATE:
            raise HttpError(403, "FORBIDDEN", "Internal admins only") from None
        raise
    return org_detail(pool, org_id)


# --- Account deletion (S21) ---


# Delete the caller's account and everything that is theirs; cases
# they wrote stay, credited to a deleted user
def delete_account(pool: ConnectionPool, user: Actor) -> None:
    try:
        with transaction(pool) as conn:
            delete_account_rows(conn, user.id)
    except pg_errors.Error as error:
        if error.sqlstate == LAST_ADMIN_STATE:
            raise DomainError("LAST_ADMIN", LAST_ADMIN_MESSAGE) from None
        raise
