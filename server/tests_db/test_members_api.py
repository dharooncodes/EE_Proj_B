# Author:      Wajid Ali Saleem Chaudhry
# Description: Membership API integration tests against the local
#              Supabase stack — profiles, joining and leaving by code,
#              org admins managing their members (S5), internal admins
#              managing orgs and users, and the role audit trail (S4).

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg.rows import dict_row

from app.db.pool import create_pool
from app.domain.terms import TERMS_VERSION
from app.main import create_app
from tests.helpers import SteppedUpIssuer, password_typed
from tests.images import make_image
from tests_db.helpers import ADMIN_URL, API_URL, enrol

# --- Seed accounts and orgs (supabase/seed.sql) ---

ADMIN = "11111111-1111-4111-8111-000000000001"
AUTHOR = "11111111-1111-4111-8111-000000000002"  # Northfield
STUDENT = "11111111-1111-4111-8111-000000000004"  # Northfield player
ORG_ADMIN = "11111111-1111-4111-8111-000000000005"  # Northfield
INTERNAL = "00000000-0000-4000-8000-000000000001"
NORTHFIELD = "00000000-0000-4000-8000-000000000002"
SOUTHBANK = "00000000-0000-4000-8000-000000000003"
SEED_ORGS = [INTERNAL, NORTHFIELD, SOUTHBANK]
NORTHFIELD_CODE = "NRTHFD26"

# Accounts for this file only: (id, role, org, display name)
MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-000000000001"  # Northfield player
WRITER = "bbbbbbbb-bbbb-4bbb-8bbb-000000000002"  # Northfield author
LONER = "bbbbbbbb-bbbb-4bbb-8bbb-000000000003"  # player, no org
RIVAL = "bbbbbbbb-bbbb-4bbb-8bbb-000000000004"  # Southbank player
TEST_USERS = {
    MEMBER: ("player", NORTHFIELD, "Mia Member"),
    WRITER: ("author", NORTHFIELD, "Will Writer"),
    LONER: ("player", None, None),
    RIVAL: ("player", SOUTHBANK, "Rory Rival"),
}

# --- Setup ---


# Superuser connection that commits each statement (for setup)
@pytest.fixture(scope="module")
def admin_db():
    with psycopg.connect(
        ADMIN_URL, autocommit=True, row_factory=dict_row
    ) as conn:
        yield conn


# Remove this file's accounts and orgs, and restore Northfield's code
def remove(admin_db):
    admin_db.execute(
        "delete from auth.users where id = any(%s)", [list(TEST_USERS)]
    )
    admin_db.execute(
        "delete from organizations where not (id = any(%s))", [SEED_ORGS]
    )
    admin_db.execute(
        "update organizations set join_code = %s where id = %s",
        [NORTHFIELD_CODE, NORTHFIELD],
    )


# Create this file's accounts as listed in TEST_USERS
def create_accounts(admin_db):
    for number, (user_id, (role, org, name)) in enumerate(
        TEST_USERS.items(), 1
    ):
        email = f"mem-test-{number}@example.com"
        admin_db.execute(
            "insert into auth.users (id, aud, role, email)"
            " values (%s, 'authenticated', 'authenticated', %s)",
            [user_id, email],
        )
        admin_db.execute(
            """
            insert into users (
              id, organization_id, role, email, display_name,
              accepted_terms_at, terms_version, age_confirmed_at,
              confirmed_min_age
            ) values (%s, %s, %s, %s, %s, now(), %s, now(), 18)
            """,
            [user_id, org, role, email, name, TERMS_VERSION],
        )


# Every test starts from the same accounts and codes, and leaves no
# trace for the other test files
@pytest.fixture(autouse=True)
def clean(admin_db):
    remove(admin_db)
    create_accounts(admin_db)
    yield
    remove(admin_db)


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


# The real app over the least-privilege pool
@pytest.fixture(scope="module")
def client(issuer):
    pool = create_pool(API_URL)
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client
    pool.close()


# Calls the API as one user
class As:
    # Remember who is calling, and how long ago they typed their password
    def __init__(self, client, issuer, user_id, age):
        self.client = client
        self.headers = issuer.auth(user_id, claims={"amr": password_typed(age)})

    # METHOD path with an optional JSON body
    def call(self, method, path, body=None):
        return self.client.request(
            method, path, json=body, headers=self.headers
        )

    # GET path
    def get(self, path):
        return self.call("GET", path)

    # POST body to path
    def post(self, path, body=None):
        return self.call("POST", path, body)

    # PATCH body to path
    def patch(self, path, body):
        return self.call("PATCH", path, body)

    # DELETE path
    def delete(self, path):
        return self.call("DELETE", path)

    # PUT raw bytes to path with this Content-Type
    def put_bytes(self, path, data, content_type):
        headers = self.headers | {"Content-Type": content_type}
        return self.client.put(path, content=data, headers=headers)


# as_(LONER).post("/me/org", {"code": ...})
@pytest.fixture
def as_(client, issuer):
    return lambda user_id, age=0: As(client, issuer, user_id, age)


# Status code and error code of a failed reply
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# The user's audit rows, oldest first, as (reason, by, from, to org)
def audit(admin_db, user_id):
    rows = admin_db.execute(
        """
        select reason, changed_by::text, from_role::text, to_role::text,
               from_org_id::text, to_org_id::text
          from role_changes where user_id = %s order by changed_at, id
        """,
        [user_id],
    ).fetchall()
    return [tuple(row.values()) for row in rows]


# --- Profile ---


# The profile shows email, name and org; the name can be set and
# cleared, but not made too long
def test_profile_and_display_name(as_):
    me = as_(MEMBER).get("/me").json()
    assert me["email"] == "mem-test-1@example.com"
    assert me["displayName"] == "Mia Member"
    assert me["organization"]["id"] == NORTHFIELD

    renamed = as_(MEMBER).patch("/me", {"displayName": "  Dr Mia  "})
    assert renamed.json()["displayName"] == "Dr Mia"
    cleared = as_(MEMBER).patch("/me", {"displayName": " "})
    assert cleared.json()["displayName"] is None
    too_long = as_(MEMBER).patch("/me", {"displayName": "x" * 81})
    assert error_of(too_long) == (400, "INVALID_INPUT")


# Settings start at the defaults; each can change on its own, and an
# unknown font or a non-boolean switch is refused
def test_display_settings(as_):
    me = as_(MEMBER).get("/me").json()
    assert (me["ecgEnabled"], me["font"]) == (True, "classic")

    off = as_(MEMBER).patch("/me/settings", {"ecgEnabled": False})
    assert (off.json()["ecgEnabled"], off.json()["font"]) == (False, "classic")
    font = as_(MEMBER).patch("/me/settings", {"font": "lexend"})
    assert (font.json()["ecgEnabled"], font.json()["font"]) == (False, "lexend")
    assert as_(MEMBER).get("/me").json()["font"] == "lexend"

    bad_font = as_(MEMBER).patch("/me/settings", {"font": "comic-sans"})
    assert error_of(bad_font) == (400, "INVALID_INPUT")
    bad_switch = as_(MEMBER).patch("/me/settings", {"ecgEnabled": "nope"})
    assert error_of(bad_switch) == (400, "INVALID_INPUT")
    # Settings are the caller's own: another player's stay untouched
    assert as_(LONER).get("/me").json()["font"] == "classic"


# Pronouns are optional free text: set, trimmed, cleared, capped
def test_pronouns(as_):
    assert as_(MEMBER).get("/me").json()["pronouns"] is None
    set_ = as_(MEMBER).patch("/me/pronouns", {"pronouns": "  she/her "})
    assert set_.json()["pronouns"] == "she/her"
    blank = as_(MEMBER).patch("/me/pronouns", {"pronouns": " "})
    assert blank.json()["pronouns"] is None
    as_(MEMBER).patch("/me/pronouns", {"pronouns": "they/them"})
    cleared = as_(MEMBER).patch("/me/pronouns", {"pronouns": None})
    assert cleared.json()["pronouns"] is None
    too_long = as_(MEMBER).patch("/me/pronouns", {"pronouns": "x" * 21})
    assert error_of(too_long) == (400, "INVALID_INPUT")


PNG = make_image("PNG")
JPEG = make_image("JPEG", (300, 300))


# A picture is stored re-encoded as WebP, served back, replaced,
# private to its owner, and removed again
def test_avatar_round_trip(as_):
    me = as_(MEMBER)
    assert me.get("/me").json()["avatarUpdatedAt"] is None
    assert error_of(me.get("/me/avatar")) == (404, "NOT_FOUND")

    saved = me.put_bytes("/me/avatar", PNG, "image/png")
    assert saved.status_code == 200
    assert saved.json()["avatarUpdatedAt"]
    served = me.get("/me/avatar")
    assert served.content[8:12] == b"WEBP"
    assert served.content != PNG
    assert served.headers["content-type"] == "image/webp"
    assert served.headers["x-content-type-options"] == "nosniff"
    assert served.headers["content-security-policy"].startswith(
        "default-src 'none'"
    )

    # A replacement is re-encoded too, whatever the header claimed
    me.put_bytes("/me/avatar", JPEG, "image/png")
    replaced = me.get("/me/avatar")
    assert replaced.headers["content-type"] == "image/webp"
    assert replaced.content != served.content

    # Another player never sees it
    assert error_of(as_(LONER).get("/me/avatar")) == (404, "NOT_FOUND")

    removed = me.delete("/me/avatar")
    assert removed.json()["avatarUpdatedAt"] is None
    assert me.get("/me/avatar").status_code == 404


# Anything but a small PNG / JPEG / WebP is refused
def test_avatar_rejects_bad_files(as_):
    me = as_(MEMBER)
    svg = b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>"
    disguised = me.put_bytes("/me/avatar", svg, "image/png")
    assert error_of(disguised) == (400, "INVALID_IMAGE")
    empty = me.put_bytes("/me/avatar", b"", "image/png")
    assert error_of(empty) == (400, "INVALID_IMAGE")
    # PNG magic bytes with nothing real behind them
    fake = b"\x89PNG\r\n\x1a\n" + bytes(64)
    fake_res = me.put_bytes("/me/avatar", fake, "image/png")
    assert error_of(fake_res) == (400, "INVALID_IMAGE")
    # A small file that would unpack into 4 million pixels
    bomb = make_image("PNG", (2000, 2000))
    bomb_res = me.put_bytes("/me/avatar", bomb, "image/png")
    assert error_of(bomb_res) == (413, "IMAGE_TOO_LARGE")
    big = me.put_bytes("/me/avatar", PNG + b"\x00" * 97 * 1024, "image/png")
    assert error_of(big) == (413, "IMAGE_TOO_LARGE")
    huge = me.put_bytes("/me/avatar", PNG + b"\x00" * 200 * 1024, "image/png")
    assert huge.status_code == 413
    assert me.get("/me").json()["avatarUpdatedAt"] is None


# --- Joining and leaving ---


# A player joins with the code as typed, can't join twice, leaves,
# and each step is on record
def test_join_and_leave(as_, admin_db):
    joined = as_(LONER).post("/me/org", {"code": "nrth fd26"})
    assert joined.status_code == 200
    assert joined.json()["organization"]["id"] == NORTHFIELD
    again = as_(LONER).post("/me/org", {"code": "STHB-NK27"})
    assert error_of(again) == (409, "ALREADY_IN_ORG")

    left = as_(LONER).delete("/me/org")
    assert left.json()["organization"] is None
    assert error_of(as_(LONER).delete("/me/org")) == (409, "NOT_IN_ORG")
    assert audit(admin_db, LONER) == [
        ("join", LONER, "player", "player", None, NORTHFIELD),
        ("leave", LONER, "player", "player", NORTHFIELD, None),
    ]


# Wrong and impossible codes get the same reply; staff can't join
@pytest.mark.parametrize("code", ["ZZZZ-ZZZZ", "x", "NRTH-FD20"])
def test_bad_codes(as_, code):
    res = as_(LONER).post("/me/org", {"code": code})
    assert error_of(res) == (404, "INVALID_CODE")


# Authors and admins change org only through an admin
def test_staff_cannot_join(as_):
    res = as_(AUTHOR).post("/me/org", {"code": "STHB-NK27"})
    assert error_of(res) == (403, "FORBIDDEN")


# --- Org admins ---


# Only org admins use /org
def test_org_admins_only(as_):
    for user_id in (STUDENT, AUTHOR, ADMIN):
        assert error_of(as_(user_id).get("/org")) == (403, "FORBIDDEN")


# The org admin sees their org's code, counts and members only
def test_org_view_and_members(as_):
    org = as_(ORG_ADMIN).get("/org").json()
    assert (org["id"], org["joinCode"]) == (NORTHFIELD, "NRTH-FD26")
    assert org["roleCounts"]["org_admin"] == 1
    assert org["memberCount"] == sum(org["roleCounts"].values())

    listed = as_(ORG_ADMIN).get("/org/members").json()
    ids = [member["id"] for member in listed]
    assert MEMBER in ids and WRITER in ids and ORG_ADMIN in ids
    assert RIVAL not in ids and LONER not in ids
    mia = next(member for member in listed if member["id"] == MEMBER)
    assert (mia["name"], mia["joinedAt"]) == ("Mia Member", None)


# Rotating the code retires the old one at once
def test_rotate_join_code(as_):
    rotated = as_(ORG_ADMIN).post("/org/join-code").json()
    assert rotated["joinCode"] != "NRTH-FD26"
    assert rotated["joinCodeRotatedAt"]
    old = as_(LONER).post("/me/org", {"code": "NRTH-FD26"})
    assert error_of(old) == (404, "INVALID_CODE")
    new = as_(LONER).post("/me/org", {"code": rotated["joinCode"].lower()})
    assert new.json()["organization"]["id"] == NORTHFIELD
    joined_at = next(
        member["joinedAt"]
        for member in as_(ORG_ADMIN).get("/org/members").json()
        if member["id"] == LONER
    )
    assert joined_at is not None


# Promote, demote and remove members of their own org, on record
def test_manage_members(as_, admin_db):
    promoted = as_(ORG_ADMIN).patch(
        f"/org/members/{MEMBER}", {"role": "author"}
    )
    assert promoted.json()["role"] == "author"
    as_(ORG_ADMIN).patch(f"/org/members/{MEMBER}", {"role": "player"})
    # Asking for the current role changes nothing and logs nothing
    as_(ORG_ADMIN).patch(f"/org/members/{MEMBER}", {"role": "player"})
    assert as_(ORG_ADMIN).delete(f"/org/members/{WRITER}").status_code == 204

    assert as_(WRITER).get("/me").json()["organization"] is None
    assert [row[0] for row in audit(admin_db, MEMBER)] == [
        "promote",
        "demote",
    ]
    assert audit(admin_db, WRITER) == [
        ("remove", ORG_ADMIN, "author", "player", NORTHFIELD, None)
    ]


# What an org admin may not do to members
def test_member_refusals(as_):
    org_admin = as_(ORG_ADMIN)
    upgrade = org_admin.patch(f"/org/members/{MEMBER}", {"role": "org_admin"})
    assert error_of(upgrade) == (400, "INVALID_INPUT")
    for res in (
        org_admin.patch(f"/org/members/{RIVAL}", {"role": "author"}),
        org_admin.delete(f"/org/members/{RIVAL}"),
        org_admin.delete(f"/org/members/{LONER}"),
        org_admin.delete("/org/members/not-a-uuid"),
    ):
        assert error_of(res) == (404, "NOT_FOUND")
    themselves = org_admin.patch(
        f"/org/members/{ORG_ADMIN}", {"role": "author"}
    )
    assert error_of(themselves) == (403, "FORBIDDEN")


# --- Internal admins ---


# Only internal admins use /admin
def test_admins_only(as_):
    for user_id in (STUDENT, AUTHOR, ORG_ADMIN):
        res = as_(user_id).get("/admin/stats")
        assert error_of(res) == (403, "FORBIDDEN")


# Platform counts add up
def test_stats(as_, admin_db):
    stats = as_(ADMIN).get("/admin/stats").json()
    users = admin_db.execute("select count(*)::int as n from users").fetchone()
    assert sum(stats["users"].values()) == users["n"]
    assert stats["organizations"] == 3
    assert stats["cases"]["published"] >= 2
    assert stats["activeSessions"] >= 0


# Provision a university and make an existing account its org admin
def test_create_org(as_, admin_db):
    enrol(admin_db, LONER)
    res = as_(ADMIN).post(
        "/admin/orgs",
        {
            "name": "Eastgate Medical School",
            "orgAdminEmail": "MEM-TEST-3@example.com",
        },
    )
    assert res.status_code == 201, res.text
    org = res.json()
    assert org["type"] == "university"
    assert len(org["joinCode"]) == 9 and org["joinCode"][4] == "-"
    assert [m["id"] for m in org["members"]] == [LONER]
    assert as_(LONER).get("/me").json()["role"] == "org_admin"
    assert audit(admin_db, LONER) == [
        ("assign", ADMIN, "player", "org_admin", None, org["id"])
    ]
    listed = [o["name"] for o in as_(ADMIN).get("/admin/orgs").json()]
    assert "Eastgate Medical School" in listed


# A taken name or unknown email creates nothing
def test_create_org_refusals(as_, admin_db):
    taken = as_(ADMIN).post(
        "/admin/orgs", {"name": "Northfield University Medical School"}
    )
    assert error_of(taken) == (409, "ORG_EXISTS")
    unknown = as_(ADMIN).post(
        "/admin/orgs",
        {"name": "Ghost School", "orgAdminEmail": "nobody@example.com"},
    )
    assert error_of(unknown) == (404, "EMAIL_NOT_FOUND")
    count = admin_db.execute(
        "select count(*)::int as n from organizations"
    ).fetchone()
    assert count["n"] == 3


# An internal admin can't be made a university's org admin here: that
# would skip the last-admin guard (H15). Nothing is created.
def test_create_org_refuses_internal_admin(as_, admin_db):
    res = as_(ADMIN).post(
        "/admin/orgs",
        {"name": "Admin School", "orgAdminEmail": "admin@example.com"},
    )
    assert error_of(res) == (409, "ADMIN_ACCOUNT")
    assert as_(ADMIN).get("/me").json()["role"] == "admin"
    made = admin_db.execute(
        "select count(*)::int as n from organizations"
        " where name = 'Admin School'"
    ).fetchone()
    assert made["n"] == 0


# Anyone already in an org is refused, whatever their role: naming them
# here would take them from it unseen. Nothing is created.
@pytest.mark.parametrize(
    ("role", "org"),
    [
        ("org_admin", NORTHFIELD),
        ("author", NORTHFIELD),
        ("player", NORTHFIELD),
        ("author", INTERNAL),
    ],
)
def test_create_org_refuses_another_orgs_member(as_, admin_db, role, org):
    enrol(admin_db, LONER)
    admin_db.execute(
        "update users set role = %s, organization_id = %s where id = %s",
        [role, org, LONER],
    )
    res = as_(ADMIN).post(
        "/admin/orgs",
        {"name": "Taken School", "orgAdminEmail": "mem-test-3@example.com"},
    )
    assert error_of(res) == (409, "ALREADY_IN_ORG")
    kept = admin_db.execute(
        "select role, organization_id::text as org from users where id = %s",
        [LONER],
    ).fetchone()
    assert (kept["role"], kept["org"]) == (role, org)
    assert audit(admin_db, LONER) == []
    made = admin_db.execute(
        "select count(*)::int as n from organizations"
        " where name = 'Taken School'"
    ).fetchone()
    assert made["n"] == 0
    logged = admin_db.execute(
        "select count(*)::int as n from audit_events"
        " where action = 'org.create' and summary ->> 'name' = 'Taken School'"
    ).fetchone()
    assert logged["n"] == 0


# Two profiles sharing an email (a lagging copy) can't be guessed
# between; the admin is told to use the user list
def test_create_org_ambiguous_email(as_, admin_db):
    admin_db.execute(
        "update users set email = 'mem-test-3@example.com' where id = %s",
        [RIVAL],
    )
    res = as_(ADMIN).post(
        "/admin/orgs",
        {"name": "Twin School", "orgAdminEmail": "mem-test-3@example.com"},
    )
    assert error_of(res) == (409, "EMAIL_AMBIGUOUS")


# Naming an org admin needs a recent password, and a refusal creates
# nothing; a university without one doesn't ask
def test_create_org_with_an_admin_needs_a_recent_password(as_, admin_db):
    enrol(admin_db, LONER)
    stale = as_(ADMIN, age=601)
    body = {"name": "Westgate", "orgAdminEmail": "mem-test-3@example.com"}
    assert error_of(stale.post("/admin/orgs", body)) == (
        403,
        "REAUTH_REQUIRED",
    )
    assert as_(LONER).get("/me").json()["role"] == "player"
    # The same name is still free
    alone = stale.post("/admin/orgs", {"name": "Westgate"})
    assert alone.status_code == 201, alone.text


# Search by email or name, a page at a time; wildcards are literal
def test_search_users(as_):
    page = as_(ADMIN).get("/admin/users?q=mem-test").json()
    assert page["total"] == 4 and page["pageSize"] == 25
    assert [u["email"] for u in page["users"]][:2] == [
        "mem-test-1@example.com",
        "mem-test-2@example.com",
    ]
    by_name = as_(ADMIN).get("/admin/users?q=rory").json()
    assert [u["id"] for u in by_name["users"]] == [RIVAL]
    wildcard = as_(ADMIN).get("/admin/users?q=mem_test").json()
    assert wildcard["total"] == 0
    empty_page = as_(ADMIN).get("/admin/users?q=mem-test&page=2").json()
    assert empty_page["users"] == [] and empty_page["total"] == 4
    # NUL can't be compared in Postgres: a plain 400, not a 500
    assert as_(ADMIN).get("/admin/users?q=a%00b").status_code == 400


# Making an admin or org admin needs a recent password
@pytest.mark.parametrize(
    ("role", "org"), [("admin", INTERNAL), ("org_admin", NORTHFIELD)]
)
def test_promotion_needs_a_recent_password(as_, admin_db, role, org):
    enrol(admin_db, MEMBER)
    path = f"/admin/users/{MEMBER}"
    body = {"role": role, "organizationId": org}
    stale = as_(ADMIN, age=601).patch(path, body)
    assert error_of(stale) == (403, "REAUTH_REQUIRED")
    assert audit(admin_db, MEMBER) == []
    assert as_(ADMIN).patch(path, body).status_code == 200


# So do moving an org admin and stepping an admin down to one
@pytest.mark.parametrize(
    ("role", "org"), [("org_admin", NORTHFIELD), ("admin", INTERNAL)]
)
def test_placing_an_admin_needs_a_recent_password(as_, admin_db, role, org):
    admin_db.execute(
        "update users set role = %s, organization_id = %s where id = %s",
        [role, org, MEMBER],
    )
    res = as_(ADMIN, age=601).patch(
        f"/admin/users/{MEMBER}",
        {"role": "org_admin", "organizationId": SOUTHBANK},
    )
    assert error_of(res) == (403, "REAUTH_REQUIRED")
    assert audit(admin_db, MEMBER) == []


# Player and author changes never ask for it
@pytest.mark.parametrize("role", ["player", "author"])
def test_other_roles_need_no_recent_password(as_, role):
    res = as_(ADMIN, age=601).patch(
        f"/admin/users/{RIVAL}", {"role": role, "organizationId": NORTHFIELD}
    )
    assert res.status_code == 200, res.text


# Admins place anyone where the rules allow, never themselves
def test_place_user(as_, admin_db):
    moved = as_(ADMIN).patch(
        f"/admin/users/{WRITER}",
        {"role": "author", "organizationId": SOUTHBANK},
    )
    assert moved.json()["organization"]["id"] == SOUTHBANK
    assert audit(admin_db, WRITER)[0][0] == "assign"

    bad = as_(ADMIN).patch(
        f"/admin/users/{LONER}", {"role": "player", "organizationId": INTERNAL}
    )
    assert error_of(bad) == (400, "INVALID_ROLE")
    unknown_org = as_(ADMIN).patch(
        f"/admin/users/{LONER}",
        {"role": "author", "organizationId": MEMBER},
    )
    assert error_of(unknown_org) == (400, "INVALID_INPUT")
    themselves = as_(ADMIN).patch(
        f"/admin/users/{ADMIN}", {"role": "author", "organizationId": INTERNAL}
    )
    assert error_of(themselves) == (403, "FORBIDDEN")
    missing = as_(ADMIN).patch(
        f"/admin/users/{SOUTHBANK}", {"role": "player", "organizationId": None}
    )
    assert error_of(missing) == (404, "NOT_FOUND")
