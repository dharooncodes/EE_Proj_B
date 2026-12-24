# Author:      Wajid Ali Saleem Chaudhry
# Description: Authorization matrix (Phase 6, BUILD_PLAN §7): every
#              route, called as every kind of user, against their own
#              and other people's / other orgs' data. Each cell must be
#              allowed or refused exactly as the access rules say, and
#              a guard fails if a route is ever added without a row.

import logging
import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import NamedTuple

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db.pool import create_pool
from app.domain.membership import MFA_REQUIRED_ROLES
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from tests.helpers import SteppedUpIssuer
from tests_db.helpers import (
    ADMIN_URL,
    API_URL,
    email_for,
    enrol,
    make_account,
)

TERMS = TERMS_VERSION  # current terms, sent by sign-up

PUBLIC_CASE = "22222222-2222-4222-8222-000000000001"  # seed, public
PUBLIC_ACTION = "33333333-3333-4333-8333-000000000003"  # its ECG

# --- Personas ---

ANON = "anon"
# Each signed-in persona: (role, org key); a fresh account of this
# shape plays each cell, so no cell can change another's caller
PERSONAS = {
    "noorg": ("player", None),
    "player": ("player", "u1"),
    "author": ("author", "u1"),
    "orgadmin": ("org_admin", "u1"),
    "author2": ("author", "u2"),
    "orgadmin2": ("org_admin", "u2"),
    "admin": ("admin", "int"),
}
ALL = (ANON, *PERSONAS)

# Expectations: an exact refusal status, or one of these
OK = "ok"  # 2xx
REACH = "reach"  # past the access checks: 2xx or a rule's 4xx


# Signed-in personas get `signed_in` unless overridden; anonymous
# callers always get 401
def expect(signed_in, **overrides) -> dict:
    table = {persona: signed_in for persona in PERSONAS}
    return {ANON: 401} | table | overrides


EVERYONE = expect(OK)
NOBODY_ELSE = expect(404)  # someone else's session or note
PLAYERS_DENIED = {"noorg": 403, "player": 403}
RIVALS_404 = {"author2": 404, "orgadmin2": 404}  # u2's staff
# Author routes on a Northfield-like (u1) case
U1_CASE = expect(OK, **RIVALS_404, **PLAYERS_DENIED)
# Playing a u1 org-only published case
U1_PLAY = expect(OK, noorg=404, admin=404, **RIVALS_404)
ORG_ADMIN_ONLY = expect(403, orgadmin=OK, orgadmin2=OK)
# Managing a member of u1, or of u2: that org's own admin only
U1_MEMBER = expect(403, orgadmin=OK, orgadmin2=404)
U2_MEMBER = expect(403, orgadmin=404, orgadmin2=OK)
# Approving a u1 public case for the library: its org admin only (H4)
U1_CONSENT = expect(403, orgadmin=OK, **RIVALS_404)
ADMIN_ONLY = expect(403, admin=OK)
# Case report queues (H5): org admins and internal admins only
HANDLERS = expect(403, orgadmin=OK, orgadmin2=OK, admin=OK)
# A report on a u1 org-only case: its org admin only (decision 21)
U1_REPORT = expect(403, orgadmin=OK, orgadmin2=404, admin=404)

# --- World ---


# Everything the cells point at; built once for this file
class World(NamedTuple):
    orgs: dict[str, str]  # key -> org id
    u1_published: str  # u1 org-only, published
    u1_draft: str
    stranger_session: str  # a u1 player's attempt on the public case
    stranger_note: str
    refs: dict


# One cell's caller, its own attempt and note, and fresh targets
class Cell(NamedTuple):
    persona: str
    user_id: str | None
    own_session: str | None
    own_note: str | None


# Run id, so names stay unique across runs
RUN = uuid.uuid4().hex[:8]


# Autocommit superuser connection for setup and cleanup
@pytest.fixture(scope="module")
def db():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


# The API's real pool, as the least-privilege role; limits off
@pytest.fixture(scope="module")
def client(issuer):
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client
    pool.close()


# Ids made by this file, removed at the end
class Made:
    users: list[str] = []
    orgs: list[str] = []


# Auth header as user_id, password typed just now (amr), email set
def auth(issuer, user_id: str) -> dict:
    claims = {
        "email": email_for(user_id),
        "amr": [{"method": "password", "timestamp": int(time.time())}],
    }
    return issuer.auth(user_id, claims=claims)


# A fresh account with this role in this org (None = no org)
def account(db, role: str, org_id: str | None) -> str:
    user_id = str(uuid.uuid4())
    Made.users.append(user_id)
    make_account(db, user_id, role=role, org_id=org_id)
    return user_id


# A new organisation of this type
def org(db, kind: str, name: str, code: str | None = None) -> str:
    org_id = db.execute(
        "insert into organizations (name, type, join_code)"
        " values (%s, %s, %s) returning id::text as id",
        [f"Matrix {name} {RUN}", kind, code],
    ).fetchone()["id"]
    Made.orgs.append(org_id)
    return org_id


# A started attempt on the public case for user_id; returns its id
def session(db, user_id: str) -> str:
    return db.execute(
        "insert into player_sessions (user_id, case_id, moves_remaining,"
        " starting_points, points_remaining)"
        " values (%s, %s, 10, 1000, 1000) returning id::text as id",
        [user_id, PUBLIC_CASE],
    ).fetchone()["id"]


# A note on session_id; returns its id
def note(db, session_id: str) -> str:
    return db.execute(
        "insert into session_notes (session_id, body)"
        " values (%s, 'Matrix note') returning id::text as id",
        [session_id],
    ).fetchone()["id"]


# A complete case document, ready for review
def ready_doc(refs: dict, title: str = "Matrix case") -> dict:
    return {
        "title": title,
        "summary": "Short of breath after surgery.",
        "disciplineId": refs["discipline"],
        "patientName": "Ada Patient",
        "patientAge": 54,
        "patientSex": "Female",
        "correctCategoryId": refs["answer"],
        "history": [{"section": "Presenting complaint", "body": "Dyspnoea"}],
        "vitals": [{"label": "SpO2", "value": "89", "unit": "%"}],
        "timeline": [
            {
                "source": "nurse",
                "storyDay": 1,
                "storyTime": "08:30",
                "body": "Admitted from the ward",
            },
        ],
        "actions": [
            {
                "key": "ctpa",
                "kind": "investigation",
                "label": "CTPA",
                "cost": 1,
                "resultTitle": "CTPA",
                "resultBody": "Clot",
            },
            {
                "key": "ddimer",
                "kind": "investigation",
                "label": "D-dimer",
                "cost": 1,
                "resultTitle": "D-dimer",
                "resultBody": "Raised",
            },
            {
                "key": "consult",
                "kind": "consult",
                "label": "Consultant",
                "cost": 0,
                "resultTitle": "Advice",
                "resultBody": "Think about her surgery",
            },
        ],
        "symptoms": [
            {"name": "Chest pain", "isKeySymptom": True},
            {"name": "Clot", "revealedBy": "ctpa"},
        ],
    }


# Create a case through the API as author_id; returns its id
def create_case(client, issuer, author_id: str, refs: dict) -> str:
    res = client.post(
        "/author/cases", json=ready_doc(refs), headers=auth(issuer, author_id)
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


# Move a case through the API (recording today's clinical review
# before a publish); asserts it worked
def move(client, issuer, user_id: str, case_id: str, to: str) -> None:
    if to == "published":
        res = client.put(
            f"/author/cases/{case_id}/clinical-review",
            json=review_body(),
            headers=auth(issuer, user_id),
        )
        assert res.status_code == 200, res.text
    res = client.post(
        f"/author/cases/{case_id}/status",
        json={"version": 1, "to": to, "attestNoPatientData": True},
        headers=auth(issuer, user_id),
    )
    assert res.status_code == 200, res.text


# A clinical review (H6) dated today, of a never-saved case
def review_body() -> dict:
    return {
        "version": 1,
        "reviewerName": "Dr Ada Reviewer",
        "reviewerCredentials": "MBBS, MRCP",
        "reviewedOn": datetime.now(UTC).date().isoformat(),
    }


# Delete everything this file made; seed rows are never touched
def clean(db) -> None:
    # Audit rows first, while their actors and orgs can still be found
    # (H3: case, member and org actions, and org deletions, log rows)
    db.execute(
        """
        delete from audit_events
         where actor_id = any(%(users)s::uuid[])
            or target_id = any(%(users)s::uuid[] || %(orgs)s::uuid[])
            or organization_id = any(%(orgs)s::uuid[])
            or organization_id in (
              select id from organizations where name like %(names)s
            )
        """,
        {"users": Made.users, "orgs": Made.orgs, "names": f"Matrix % {RUN}"},
    )
    db.execute(
        "delete from auth.users where id = any(%s::uuid[])", [Made.users]
    )
    db.execute(
        "delete from cases where organization_id = any(%s::uuid[])",
        [Made.orgs],
    )
    db.execute(
        "delete from organizations where id = any(%s::uuid[]) or name like %s",
        [Made.orgs, f"Matrix % {RUN}"],
    )


# The shared targets, removed again after the last cell
@pytest.fixture(scope="module")
def world(db, client, issuer) -> World:
    Made.users, Made.orgs = [], []
    try:
        yield build_world(db, client, issuer)
    finally:
        clean(db)


# Orgs, the case authors, the cases and a stranger's attempt
def build_world(db, client, issuer) -> World:
    refs = db.execute(
        "select (select id::text from disciplines"
        "         where slug = 'internal-medicine') as discipline,"
        "       (select id::text from hypothesis_categories"
        "         where slug = 'adverse-drug-reaction') as answer"
    ).fetchone()
    orgs = {
        "u1": org(db, "university", "U1", "MTRXK2PQ"),
        "u2": org(db, "university", "U2", "MTRXK3PQ"),
        "int": org(db, "internal", "Internal"),
    }
    owner = account(db, "author", orgs["u1"])
    approver = account(db, "org_admin", orgs["u1"])
    enrol(db, approver)
    published = create_case(client, issuer, owner, refs)
    move(client, issuer, owner, published, "in_review")
    move(client, issuer, approver, published, "published")
    stranger_session = session(db, account(db, "player", orgs["u1"]))
    return World(
        orgs=orgs,
        u1_published=published,
        u1_draft=create_case(client, issuer, owner, refs),
        stranger_session=stranger_session,
        stranger_note=note(db, stranger_session),
        refs=refs | {"owner": owner},
    )


# --- Routes ---

# Builds (path params, body) for one cell
Setup = Callable[..., tuple[dict, object]]


# One row of the matrix
class Row(NamedTuple):
    name: str
    method: str
    path: str  # FastAPI path template
    expect: dict
    setup: Setup | None = None


# No params, no body
def nothing(**_):
    return {}, None


# Fixed body, no params
def body(value) -> Setup:
    return lambda **_: ({}, value)


# The caller's own attempt (and note)
def own(**ctx):
    cell = ctx["cell"]
    return {"session_id": cell.own_session, "note_id": cell.own_note}, None


# Someone else's attempt (and note)
def others(**ctx):
    world = ctx["world"]
    return {
        "session_id": world.stranger_session,
        "note_id": world.stranger_note,
    }, None


# Same params as `params`, with a body
def with_body(params: Setup, value) -> Setup:
    return lambda **ctx: (params(**ctx)[0], value)


# The current u1 join code (rotations in other cells change it)
def u1_code(**ctx):
    code = (
        ctx["db"]
        .execute(
            "select join_code from organizations where id = %s",
            [ctx["world"].orgs["u1"]],
        )
        .fetchone()["join_code"]
    )
    return {}, {"code": code}


# A case id from the world
def case(attr: str, value=None) -> Setup:
    return lambda **ctx: (
        {"case_id": getattr(ctx["world"], attr)},
        value(ctx) if callable(value) else value,
    )


# A fresh u1 draft written by the world's u1 author, with a body
def fresh_u1_draft(make_body=None) -> Setup:
    # Create the draft, then build the body for it
    def setup(**ctx):
        world = ctx["world"]
        case_id = create_case(
            ctx["client"], ctx["issuer"], world.refs["owner"], world.refs
        )
        value = make_body(world) if make_body else None
        return {"case_id": case_id}, value

    return setup


# A fresh u1 public case in review, with the consent body
def fresh_u1_public_review(**ctx):
    case_ids, _ = fresh_u1_draft()(**ctx)
    ctx["db"].execute(
        "update cases set status = 'in_review', visibility = 'public'"
        " where id = %s",
        [case_ids["case_id"]],
    )
    return case_ids, {"version": 1, "agreeLicence": True}


# A fresh player in org `key` as the target user
def fresh_member(key: str, value=None) -> Setup:
    return lambda **ctx: (
        {"user_id": account(ctx["db"], "player", ctx["world"].orgs[key])},
        value,
    )


# A fresh u1 player with a verified authenticator, so there is
# something to reset
def enrolled_member(**ctx):
    user_id = account(ctx["db"], "player", ctx["world"].orgs["u1"])
    enrol(ctx["db"], user_id)
    return {"user_id": user_id}, None


# The new org body for POST /admin/orgs
def new_org(**_):
    return {}, {"name": f"Matrix new {uuid.uuid4().hex[:10]} {RUN}"}


# u1 by id
def u1_org(**ctx):
    return {"org_id": ctx["world"].orgs["u1"]}, None


# A throwaway university and its exact name, for DELETE /admin/orgs
def doomed_org(**ctx):
    name = f"doomed {uuid.uuid4().hex[:10]}"
    org_id = org(ctx["db"], "university", name)
    return {"org_id": org_id}, {"confirmName": f"Matrix {name} {RUN}"}


# A report on the world's u1 published case, open or resolved
def fresh_report(status: str, value=None) -> Setup:
    # Insert it directly, with no reporter
    def setup(**ctx):
        row = (
            ctx["db"]
            .execute(
                "insert into case_reports (case_id, case_version, category,"
                " details, status, resolved_at) values (%s, 1, 'other',"
                " 'matrix', %s, case when %s = 'resolved' then now() end)"
                " returning id::text",
                [ctx["world"].u1_published, status, status],
            )
            .fetchone()
        )
        return {"report_id": row["id"]}, value

    return setup


SUBMISSION = {"confidence": "unsure"}
REPORT = {"category": "wording", "details": "Typo in the history"}

ROWS = [
    Row("health", "GET", "/health", {p: OK for p in ALL}),
    # /me
    Row(
        "create profile",
        "POST",
        "/me",
        EVERYONE,
        body(
            {
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 18,
            }
        ),
    ),
    Row("read profile", "GET", "/me", EVERYONE),
    Row(
        "accept terms again",
        "POST",
        "/me/accept-terms",
        EVERYONE,
        body(
            {
                "acceptedTerms": True,
                "termsVersion": TERMS,
                "confirmedMinAge": 18,
            }
        ),
    ),
    Row("rename", "PATCH", "/me", EVERYONE, body({"displayName": "Matrix"})),
    Row(
        "pronouns",
        "PATCH",
        "/me/pronouns",
        EVERYONE,
        body({"pronouns": "they/them"}),
    ),
    # A JSON body isn't an image, so a signed-in caller gets 400
    Row("upload picture", "PUT", "/me/avatar", expect(REACH)),
    Row("read picture", "GET", "/me/avatar", expect(404)),
    Row("remove picture", "DELETE", "/me/avatar", EVERYONE),
    Row(
        "settings",
        "PATCH",
        "/me/settings",
        EVERYONE,
        body({"font": "modern"}),
    ),
    Row("delete account", "DELETE", "/me", EVERYONE),
    Row("own stats", "GET", "/me/stats", EVERYONE),
    Row("own data export", "GET", "/me/export", EVERYONE),
    Row(
        "join org",
        "POST",
        "/me/org",
        expect(403, noorg=OK, player=REACH),
        u1_code,
    ),
    Row("leave org", "DELETE", "/me/org", expect(403, noorg=REACH, player=OK)),
    # Library and play
    Row("disciplines", "GET", "/disciplines", EVERYONE),
    Row("case list", "GET", "/cases", EVERYONE),
    Row("categories", "GET", "/hypothesis-categories", EVERYONE),
    Row(
        "org-only case",
        "GET",
        "/cases/{case_id}",
        U1_PLAY,
        case("u1_published"),
    ),
    Row(
        "unpublished case",
        "GET",
        "/cases/{case_id}",
        expect(404),
        case("u1_draft"),
    ),
    Row(
        "start org-only case",
        "POST",
        "/sessions",
        U1_PLAY,
        lambda **ctx: ({}, {"caseId": ctx["world"].u1_published}),
    ),
    Row("attempt list", "GET", "/sessions", EVERYONE),
    Row("own attempt", "GET", "/sessions/{session_id}", EVERYONE, own),
    Row(
        "other's attempt", "GET", "/sessions/{session_id}", NOBODY_ELSE, others
    ),
    Row(
        "own action",
        "POST",
        "/sessions/{session_id}/actions",
        EVERYONE,
        with_body(own, {"actionId": PUBLIC_ACTION}),
    ),
    Row(
        "other's action",
        "POST",
        "/sessions/{session_id}/actions",
        NOBODY_ELSE,
        with_body(others, {"actionId": PUBLIC_ACTION}),
    ),
    Row(
        "own question",
        "POST",
        "/sessions/{session_id}/questions",
        expect(REACH),
        with_body(own, {"body": "Is it a drug reaction?"}),
    ),
    Row(
        "other's question",
        "POST",
        "/sessions/{session_id}/questions",
        NOBODY_ELSE,
        with_body(others, {"body": "Is it a drug reaction?"}),
    ),
    Row(
        "own new note",
        "POST",
        "/sessions/{session_id}/notes",
        EVERYONE,
        with_body(own, {"body": "Matrix"}),
    ),
    Row(
        "other's new note",
        "POST",
        "/sessions/{session_id}/notes",
        NOBODY_ELSE,
        with_body(others, {"body": "Matrix"}),
    ),
    Row(
        "own note edit",
        "PUT",
        "/sessions/{session_id}/notes/{note_id}",
        EVERYONE,
        with_body(own, {"body": "Edited"}),
    ),
    Row(
        "other's note edit",
        "PUT",
        "/sessions/{session_id}/notes/{note_id}",
        NOBODY_ELSE,
        with_body(others, {"body": "Edited"}),
    ),
    Row(
        "own note delete",
        "DELETE",
        "/sessions/{session_id}/notes/{note_id}",
        EVERYONE,
        own,
    ),
    Row(
        "other's note delete",
        "DELETE",
        "/sessions/{session_id}/notes/{note_id}",
        NOBODY_ELSE,
        others,
    ),
    Row(
        "own submission",
        "POST",
        "/sessions/{session_id}/submission",
        expect(REACH),
        lambda **ctx: (
            own(**ctx)[0],
            SUBMISSION | {"hypothesisCategoryId": ctx["world"].refs["answer"]},
        ),
    ),
    Row(
        "other's submission",
        "POST",
        "/sessions/{session_id}/submission",
        NOBODY_ELSE,
        lambda **ctx: (
            others(**ctx)[0],
            SUBMISSION | {"hypothesisCategoryId": ctx["world"].refs["answer"]},
        ),
    ),
    Row(
        "own reveal",
        "POST",
        "/sessions/{session_id}/reveal",
        expect(REACH),
        own,
    ),
    Row(
        "other's reveal",
        "POST",
        "/sessions/{session_id}/reveal",
        NOBODY_ELSE,
        others,
    ),
    # Authoring (own org only; internal admins everywhere)
    Row(
        "author list",
        "GET",
        "/author/cases",
        expect(OK, **PLAYERS_DENIED),
    ),
    Row(
        "author create",
        "POST",
        "/author/cases",
        expect(OK, **PLAYERS_DENIED),
        lambda **ctx: ({}, ready_doc(ctx["world"].refs)),
    ),
    Row(
        "author read",
        "GET",
        "/author/cases/{case_id}",
        U1_CASE,
        case("u1_draft"),
    ),
    Row(
        "author save",
        "PUT",
        "/author/cases/{case_id}",
        U1_CASE,
        fresh_u1_draft(lambda w: ready_doc(w.refs) | {"version": 1}),
    ),
    Row(
        "author delete",
        "DELETE",
        "/author/cases/{case_id}",
        U1_CASE,
        fresh_u1_draft(),
    ),
    Row(
        "submit for review",
        "POST",
        "/author/cases/{case_id}/status",
        U1_CASE,
        fresh_u1_draft(
            lambda _w: {
                "version": 1,
                "to": "in_review",
                "attestNoPatientData": True,
            }
        ),
    ),
    Row(
        "approve for public library",
        "POST",
        "/author/cases/{case_id}/public-consent",
        U1_CONSENT,
        fresh_u1_public_review,
    ),
    Row(
        "record clinical review",
        "PUT",
        "/author/cases/{case_id}/clinical-review",
        U1_CASE,
        fresh_u1_draft(lambda _w: review_body()),
    ),
    Row(
        "status history",
        "GET",
        "/author/cases/{case_id}/history",
        U1_CASE,
        case("u1_draft"),
    ),
    Row(
        "preview",
        "GET",
        "/author/cases/{case_id}/preview",
        U1_CASE,
        case("u1_draft"),
    ),
    # University admin portal
    Row("org portal", "GET", "/org", ORG_ADMIN_ONLY),
    Row("rotate code", "POST", "/org/join-code", ORG_ADMIN_ONLY),
    Row("members", "GET", "/org/members", ORG_ADMIN_ONLY),
    Row(
        "promote u1 member",
        "PATCH",
        "/org/members/{user_id}",
        U1_MEMBER,
        fresh_member("u1", {"role": "author"}),
    ),
    Row(
        "promote u2 member",
        "PATCH",
        "/org/members/{user_id}",
        U2_MEMBER,
        fresh_member("u2", {"role": "author"}),
    ),
    Row(
        "remove u1 member",
        "DELETE",
        "/org/members/{user_id}",
        U1_MEMBER,
        fresh_member("u1"),
    ),
    Row(
        "remove u2 member",
        "DELETE",
        "/org/members/{user_id}",
        U2_MEMBER,
        fresh_member("u2"),
    ),
    # Internal admin centre
    Row("platform stats", "GET", "/admin/stats", ADMIN_ONLY),
    Row("org list", "GET", "/admin/orgs", ADMIN_ONLY),
    Row("new org", "POST", "/admin/orgs", ADMIN_ONLY, new_org),
    Row("org detail", "GET", "/admin/orgs/{org_id}", ADMIN_ONLY, u1_org),
    Row("org export", "GET", "/admin/orgs/{org_id}/export", ADMIN_ONLY, u1_org),
    Row("delete org", "DELETE", "/admin/orgs/{org_id}", ADMIN_ONLY, doomed_org),
    Row(
        "org retention",
        "PUT",
        "/admin/orgs/{org_id}/retention",
        ADMIN_ONLY,
        with_body(u1_org, {"idleDays": None}),
    ),
    # Leaderboards (M1): the u1 board stays off, so its members get
    # LEADERBOARD_OFF; people with no university see the public one
    Row("board", "GET", "/leaderboard", expect(409, noorg=OK, admin=OK)),
    Row("board settings", "GET", "/me/leaderboard", EVERYONE),
    Row(
        "roll nickname",
        "POST",
        "/me/leaderboard/nickname",
        expect(403, noorg=OK, player=OK),
    ),
    Row(
        "hide from board",
        "PUT",
        "/me/leaderboard",
        expect(403, noorg=OK, player=OK),
        body({"listed": False, "boardOrgId": None}),
    ),
    Row(
        "org leaderboard",
        "PUT",
        "/org/leaderboard",
        ORG_ADMIN_ONLY,
        body({"enabled": False}),
    ),
    Row("user search", "GET", "/admin/users", ADMIN_ONLY),
    Row("audit log", "GET", "/admin/audit", ADMIN_ONLY),
    Row(
        "report a case",
        "POST",
        "/cases/{case_id}/reports",
        U1_PLAY,
        case("u1_published", REPORT),
    ),
    Row("report queue", "GET", "/reports", HANDLERS),
    Row(
        "resolve report",
        "POST",
        "/reports/{report_id}/resolve",
        U1_REPORT,
        fresh_report("open", {}),
    ),
    Row(
        "reopen report",
        "POST",
        "/reports/{report_id}/reopen",
        U1_REPORT,
        fresh_report("resolved"),
    ),
    Row(
        "place user",
        "PATCH",
        "/admin/users/{user_id}",
        ADMIN_ONLY,
        lambda **ctx: (
            fresh_member("u1")(**ctx)[0],
            {"role": "author", "organizationId": ctx["world"].orgs["u1"]},
        ),
    ),
    Row(
        "reset two-step",
        "POST",
        "/admin/users/{user_id}/mfa-reset",
        ADMIN_ONLY,
        enrolled_member,
    ),
]

# --- Cells ---


# Make the caller for one cell: a fresh account shaped like the
# persona, with its own attempt and note
def make_cell(db, world: World, persona: str) -> Cell:
    if persona == ANON:
        return Cell(ANON, None, None, None)
    role, org_key = PERSONAS[persona]
    user_id = account(db, role, world.orgs[org_key] if org_key else None)
    if role in MFA_REQUIRED_ROLES:
        enrol(db, user_id)
    own_session = session(db, user_id)
    return Cell(persona, user_id, own_session, note(db, own_session))


# Does this status meet the expectation?
def meets(status: int, expected) -> bool:
    if expected == OK:
        return 200 <= status < 300
    if expected == REACH:
        return status < 500 and status not in (401, 403, 404)
    return status == expected


# One cell: a fresh caller of this kind calls this route
@pytest.mark.parametrize(
    ("row", "persona"),
    [(row, persona) for row in ROWS for persona in ALL],
    ids=[f"{row.name}-{persona}" for row in ROWS for persona in ALL],
)
def test_matrix(db, client, issuer, world, captured_logs, row, persona):
    captured_logs.cells += 1
    cell = make_cell(db, world, persona)
    setup = row.setup or nothing
    params, payload = setup(
        db=db, client=client, issuer=issuer, world=world, cell=cell
    )
    headers = auth(issuer, cell.user_id) if cell.user_id else {}
    res = client.request(
        row.method,
        row.path.format(**params),
        json=payload,
        headers=headers,
    )
    expected = row.expect[persona]
    assert meets(res.status_code, expected), (
        f"{row.method} {row.path} as {persona}: expected {expected},"
        f" got {res.status_code} {res.text[:200]}"
    )


# --- Logs (S20) ---


# Every log line written while this file runs, from any logger
class Captured(logging.Handler):
    # Lines and matrix cells belong to this handler, not the class
    def __init__(self) -> None:
        super().__init__(level=logging.DEBUG)
        self.lines: list[str] = []
        self.cells = 0

    # Keep the message and any attached traceback text
    def emit(self, record: logging.LogRecord) -> None:
        text = record.getMessage()
        if record.exc_info:
            text += logging.Formatter().formatException(record.exc_info)
        self.lines.append(text)


# Nothing logged carries a token, an email or a password
def assert_no_secrets(lines: list[str]) -> None:
    for line in lines:
        message = f"S20: secret in logs: {line}"
        assert "eyJ" not in line, message  # a JWT
        assert "@example.com" not in line, message
        assert "password" not in line.lower(), message


# Collect every log line written while this file runs, and check them
# once it ends (S20). Checking at teardown, not in a test of its own,
# means it runs whichever cells were selected; a failure shows as an
# error at teardown of the file's last test.
@pytest.fixture(scope="module", autouse=True)
def captured_logs():
    handler = Captured()
    root = logging.getLogger()
    old_level = root.level
    root.setLevel(logging.DEBUG)
    root.addHandler(handler)
    try:
        yield handler
    finally:
        root.removeHandler(handler)
        root.setLevel(old_level)
    if handler.cells:
        assert handler.lines, "expected some log lines to inspect"
    assert_no_secrets(handler.lines)


# --- Completeness guard ---


# Routes come from the OpenAPI schema (generated even with the docs
# pages off): FastAPI no longer flattens included routers into
# app.routes, and the schema is its public list of every route
def test_every_route_has_a_row(client):
    schema = client.app.openapi()
    routes = {
        (method.upper(), path)
        for path, operations in schema["paths"].items()
        for method in operations
    }
    covered = {(row.method, row.path) for row in ROWS}
    assert len(routes) > 40  # the schema really lists the API
    assert routes - covered == set(), "routes missing from the matrix"
    assert covered - routes == set(), "matrix rows for routes that are gone"
