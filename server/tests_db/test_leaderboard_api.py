# Author:      Wajid Ali Saleem Chaudhry
# Description: Database and API tests for the leaderboards (M1) —
#              tenant isolation, who is listed, ranking, nicknames,
#              the university switch and its audit row, and the export
#              and deletion of leaderboard data.

import uuid

import pytest
from fastapi.testclient import TestClient

from app.db.pool import create_pool
from app.domain.errors import DomainError
from app.domain.models import Actor
from app.main import create_app
from app.services import leaderboard
from tests.helpers import SteppedUpIssuer, password_typed
from tests_db.helpers import API_URL, email_for, enrol, error_code

ADMIN_ID = "11111111-1111-4111-8111-000000000001"
INTERNAL_ORG = "00000000-0000-4000-8000-000000000001"
MISSING = "00000000-0000-4000-8000-0000000000ff"
PUBLIC_CASE_ID = "22222222-2222-4222-8222-000000000001"
ROW_KEYS = {"rank", "nickname", "score", "isMe"}

CHECK_VIOLATION = "23514"
PERMISSION_DENIED = "42501"
PROTECTED_ORG = "DU002"
MISSING_ORG = "DU003"
NOT_ADMIN = "DU004"

SET = "select app_private.set_org_leaderboard(%s, %s, %s)"

# --- Setup ---


# The API's real pool, as the least-privilege role
@pytest.fixture(scope="module")
def pool():
    pool = create_pool(API_URL)
    yield pool
    pool.close()


# One throwaway signing key for this file
@pytest.fixture(scope="module")
def issuer():
    return SteppedUpIssuer()


# The app under test, rate limits off
@pytest.fixture(scope="module")
def client(pool, issuer):
    with TestClient(create_app(pool, issuer.verifier)) as client:
        yield client


# Calls the API as user_id: call("GET", "/leaderboard")
@pytest.fixture
def as_(client, issuer):
    # A caller bound to one user
    def bind(user_id):
        headers = issuer.auth(user_id, claims={"email": email_for(user_id)})

        # METHOD path with an optional JSON body
        def call(method, path, body=None):
            return client.request(method, path, json=body, headers=headers)

        return call

    return bind


# Throwaway universities and accounts, committed so the API sees them
class World:
    # Wrap the committed-rows fixture
    def __init__(self, committed):
        self.committed = committed
        self.org_ids: list[str] = []

    # A new university, its board on or off
    def university(self, enabled: bool = True) -> str:
        org_id = self.committed.conn.execute(
            "insert into organizations (name, type, leaderboard_enabled)"
            " values (%s, 'university', %s) returning id::text as id",
            [f"Board University {uuid.uuid4().hex[:8]}", enabled],
        ).fetchone()["id"]
        self.org_ids.append(org_id)
        return org_id

    # A new account in org (None = public)
    def account(self, org_id: str | None = None, role: str = "player") -> str:
        user_id = self.committed.account(
            str(uuid.uuid4()), org_id=org_id, role=role
        )
        if role == "org_admin":
            enrol(self.committed.conn, user_id)
        return user_id

    # A new player with these scored attempts, listed under a unique
    # name unless listed=False; returns (id, nickname)
    def player(self, org_id, *scores, listed=True, role="player"):
        user_id = self.account(org_id, role)
        nickname = unique_nickname()
        self.committed.conn.execute(
            "update users set leaderboard_nickname = %s,"
            " leaderboard_opt_in_at = case when %s then now() end"
            " where id = %s",
            [nickname, listed, user_id],
        )
        for attempt, score in enumerate(scores, start=1):
            self.attempt(user_id, score, attempt=attempt)
        return user_id, nickname

    # One submitted attempt on the seed case, `days` days ago
    def attempt(self, user_id, score, attempt=1, days=0, practice=False):
        conn = self.committed.conn
        session_id = conn.execute(
            "insert into player_sessions (user_id, case_id, status,"
            " moves_remaining, starting_points, points_remaining,"
            " completed_at, attempt, is_practice)"
            " values (%s, %s, 'submitted', 0, 1000, 0, now(), %s, %s)"
            " returning id",
            [user_id, PUBLIC_CASE_ID, attempt, practice],
        ).fetchone()["id"]
        conn.execute(
            "insert into submissions (session_id, hypothesis_category_id,"
            " confidence_level, is_correct, score_delta, submitted_at)"
            " select %s, correct_category_id, 'certain', true, %s,"
            " now() - make_interval(days => %s) from cases where id = %s",
            [session_id, score, days, PUBLIC_CASE_ID],
        )

    # One column of a user's row
    def value(self, user_id: str, column: str):
        return self.committed.conn.execute(
            f"select {column} as value from users where id = %s", [user_id]
        ).fetchone()["value"]


# A random nickname in the database's format
def unique_nickname() -> str:
    letters = "".join(
        chr(ord("a") + int(digit, 16)) for digit in uuid.uuid4().hex[:12]
    )
    return f"Test Q{letters} 100"


# Universities are removed after their members
@pytest.fixture
def world(committed):
    world = World(committed)
    yield world
    committed.clean()
    committed.conn.execute(
        "delete from audit_events where organization_id = any(%s::uuid[])",
        [world.org_ids],
    )
    committed.conn.execute(
        "delete from organizations where id = any(%s::uuid[])",
        [world.org_ids],
    )


# The caller's board as {nickname: (rank, score, isMe)}
def board(call, period: str = "all") -> dict:
    res = call("GET", f"/leaderboard?period={period}")
    assert res.status_code == 200, res.text
    return {
        row["nickname"]: (row["rank"], row["score"], row["isMe"])
        for row in res.json()["rows"]
    }


# Status and error code of a refusal
def error_of(res):
    return res.status_code, res.json()["error"]["code"]


# --- Tenant isolation ---


# A student sees only their own university's players, and neither a
# rival university's nor a public player
def test_org_board_holds_only_that_org(as_, world):
    mine, rival = world.university(), world.university()
    me, my_name = world.player(mine, 100)
    _, mate = world.player(mine, 200)
    world.player(rival, 900)
    world.player(None, 900)

    res = as_(me)("GET", "/leaderboard")
    assert res.json()["board"] == "org"
    assert board(as_(me)) == {mate: (1, 200, False), my_name: (2, 100, True)}


# A query string can't ask for another organisation's board
def test_org_cannot_be_chosen_by_the_client(as_, world):
    mine, rival = world.university(), world.university()
    me = world.account(mine)
    world.player(rival, 500)
    res = as_(me)("GET", f"/leaderboard?org_id={rival}&orgId={rival}")
    assert res.json()["rows"] == []


# The public board never includes a university student, listed or not
def test_students_are_never_on_the_public_board(as_, world):
    org_id = world.university()
    _, student = world.player(org_id, 900)
    me, my_name = world.player(None, 100)
    rows = board(as_(me))
    assert my_name in rows
    assert student not in rows


# A row is a rank, a generated name, a score and "is it you": no id,
# display name or email
def test_rows_hold_nothing_identifying(as_, world):
    org_id = world.university()
    me, _ = world.player(org_id, 100)
    world.committed.conn.execute(
        "update users set display_name = 'Real Name' where id = %s", [me]
    )
    res = as_(me)("GET", "/leaderboard")
    [row] = res.json()["rows"]
    assert set(row) == ROW_KEYS
    assert "Real Name" not in res.text
    assert "@example.com" not in res.text
    assert me not in res.text


# --- The switch ---


# With the board off, students and staff are both refused
@pytest.mark.parametrize("role", ["player", "author", "org_admin"])
def test_board_off(as_, world, role):
    org_id = world.university(enabled=False)
    world.player(org_id, 100)
    user_id = world.account(org_id, role)
    res = as_(user_id)("GET", "/leaderboard")
    assert error_of(res) == (409, "LEADERBOARD_OFF")
    mine = as_(user_id)("GET", "/me/leaderboard").json()
    assert (mine["board"], mine["enabled"]) == ("org", False)


# The org admin turns it on and off; each change is audited once
def test_org_admin_switches_the_board(as_, world):
    org_id = world.university(enabled=False)
    boss = world.account(org_id, "org_admin")
    student, _ = world.player(org_id, 100)

    for enabled in (True, True, False):
        res = as_(boss)("PUT", "/org/leaderboard", {"enabled": enabled})
        assert res.status_code == 200, res.text
        assert res.json()["leaderboardEnabled"] is enabled
    assert error_of(as_(student)("GET", "/leaderboard"))[1] == (
        "LEADERBOARD_OFF"
    )

    rows = world.committed.conn.execute(
        "select actor_id::text, summary from audit_events"
        " where action = 'org.leaderboard_change' and target_id = %s"
        " order by occurred_at",
        [org_id],
    ).fetchall()
    assert [row["summary"] for row in rows] == [
        {"from": False, "to": True},
        {"from": True, "to": False},
    ]
    assert {row["actor_id"] for row in rows} == {boss}


# One university's admin changes only their own university's switch
def test_switch_is_scoped_to_the_callers_org(as_, world):
    mine = world.university(enabled=False)
    rival = world.university(enabled=False)
    boss = world.account(mine, "org_admin")
    as_(boss)("PUT", "/org/leaderboard", {"enabled": True, "orgId": rival})
    enabled = world.committed.conn.execute(
        "select leaderboard_enabled from organizations where id = %s",
        [rival],
    ).fetchone()["leaderboard_enabled"]
    assert enabled is False


# Players and authors can't switch it
@pytest.mark.parametrize("role", ["player", "author"])
def test_switch_needs_the_org_admin(as_, world, role):
    user_id = world.account(world.university(), role)
    res = as_(user_id)("PUT", "/org/leaderboard", {"enabled": False})
    assert res.status_code == 403


# The function itself refuses another org's admin, internal admins, the
# internal org and a missing org
def test_function_checks_the_actor_and_org(api, world):
    mine, rival = world.university(), world.university()
    outsider = world.account(rival, "org_admin")
    internal_boss = world.account(INTERNAL_ORG, "org_admin")
    assert error_code(api, SET, [mine, outsider, False]) == NOT_ADMIN
    assert error_code(api, SET, [mine, ADMIN_ID, False]) == NOT_ADMIN
    assert (
        error_code(api, SET, [INTERNAL_ORG, internal_boss, True])
        == PROTECTED_ORG
    )
    assert error_code(api, SET, [MISSING, outsider, True]) == MISSING_ORG


# The API role can't flip the column around the audited function
def test_api_cannot_update_the_switch_directly(api):
    assert (
        error_code(api, "update organizations set leaderboard_enabled = true")
        == PERMISSION_DENIED
    )


# The internal organisation can never have a board
def test_internal_org_has_no_board(admin):
    assert (
        error_code(
            admin,
            "update organizations set leaderboard_enabled = true where id = %s",
            [INTERNAL_ORG],
        )
        == CHECK_VIOLATION
    )


# --- Who is listed and how they rank ---


# Hidden players, staff, practice runs and zero scores never appear
def test_who_is_left_out(as_, world):
    org_id = world.university()
    me, my_name = world.player(org_id, 100)
    _, hidden = world.player(org_id, 500, listed=False)
    _, staff = world.player(org_id, 500, listed=False, role="author")
    _, zero = world.player(org_id, 0)
    practiser, practice_only = world.player(org_id)
    world.attempt(practiser, 0, practice=True)

    rows = board(as_(me))
    assert set(rows) == {my_name}
    assert not {hidden, staff, zero, practice_only} & set(rows)


# Equal scores share a rank and the next rank is skipped
def test_ties_share_a_rank(as_, world):
    org_id = world.university()
    me, my_name = world.player(org_id, 50)
    _, first = world.player(org_id, 100, 200)
    _, second = world.player(org_id, 300)
    rows = board(as_(me))
    assert rows[first][:2] == (1, 300)
    assert rows[second][:2] == (1, 300)
    assert rows[my_name][:2] == (3, 50)


# The 30-day board counts only recently submitted answers
def test_last_30_days(as_, world):
    org_id = world.university()
    me, my_name = world.player(org_id, 100)
    world.attempt(me, 400, attempt=2, days=31)
    old_timer, old_name = world.player(org_id)
    world.attempt(old_timer, 900, days=45)

    assert board(as_(me))[my_name][1] == 500
    assert board(as_(me), "30d") == {my_name: (1, 100, True)}
    assert old_name in board(as_(me))


# An unknown period is refused
def test_unknown_period(as_, world):
    me = world.account(None)
    res = as_(me)("GET", "/leaderboard?period=week")
    assert error_of(res) == (400, "INVALID_INPUT")


# Below the top rows the viewer still sees their own, with its rank
def test_own_row_below_the_top(as_, world, monkeypatch):
    monkeypatch.setattr("app.services.leaderboard.TOP_ROWS", 2)
    org_id = world.university()
    for score in (900, 800, 700):
        world.player(org_id, score)
    me, my_name = world.player(org_id, 100)
    rows = board(as_(me))
    assert len(rows) == 3
    assert rows[my_name] == (4, 100, True)


# --- Nickname and listing ---


# Rolling gives a new generated name; text sent by the client is
# ignored
def test_roll_a_nickname(as_, world):
    me = world.account(None)
    call = as_(me)
    start = call("GET", "/me/leaderboard").json()
    assert start == {
        "nickname": None,
        "listed": False,
        "board": "public",
        "boardOrgId": None,
        "enabled": True,
    }
    res = call(
        "POST", "/me/leaderboard/nickname", {"nickname": "Rude Name 100"}
    )
    assert res.status_code == 200, res.text
    assert res.json()["nickname"] != "Rude Name 100"
    assert res.json()["listed"] is False
    assert world.value(me, "leaderboard_nickname") == res.json()["nickname"]


# A taken name is skipped; if every try is taken the reply is a 503
def test_nickname_clash(as_, world, monkeypatch):
    _, taken = world.player(None)
    me = world.account(None)
    names = iter([taken, "Test Qfreshname 101"])
    monkeypatch.setattr(
        "app.services.leaderboard.generate", lambda: next(names)
    )
    res = as_(me)("POST", "/me/leaderboard/nickname")
    assert res.json()["nickname"] == "Test Qfreshname 101"

    monkeypatch.setattr("app.services.leaderboard.generate", lambda: taken)
    res = as_(me)("POST", "/me/leaderboard/nickname")
    assert error_of(res) == (503, "TRY_AGAIN")


# Listing needs a nickname; hiding never does
def test_listing_needs_a_nickname(as_, world):
    me = world.account(None)
    call = as_(me)
    res = call("PUT", "/me/leaderboard", {"listed": True, "boardOrgId": None})
    assert error_of(res) == (409, "NICKNAME_REQUIRED")
    assert call(
        "PUT", "/me/leaderboard", {"listed": False, "boardOrgId": None}
    ).is_success

    call("POST", "/me/leaderboard/nickname")
    assert call(
        "PUT", "/me/leaderboard", {"listed": True, "boardOrgId": None}
    ).json()["listed"]
    first = world.value(me, "leaderboard_opt_in_at")
    call("PUT", "/me/leaderboard", {"listed": True, "boardOrgId": None})
    assert world.value(me, "leaderboard_opt_in_at") == first
    call("PUT", "/me/leaderboard", {"listed": False, "boardOrgId": None})
    assert world.value(me, "leaderboard_opt_in_at") is None


# Staff get no nickname and can't be listed
@pytest.mark.parametrize("role", ["author", "org_admin"])
def test_staff_cannot_be_listed(as_, world, role):
    user_id = world.account(world.university(), role)
    call = as_(user_id)
    assert call("POST", "/me/leaderboard/nickname").status_code == 403
    res = call("PUT", "/me/leaderboard", {"listed": False, "boardOrgId": None})
    assert res.status_code == 403


# Joining and leaving a university both take the player off the board,
# because they agreed to a different audience, and drop the nickname, so
# the old audience can't recognise them
def test_changing_org_unlists(as_, world):
    me, my_name = world.player(None, 100)
    org_id = world.university()
    code = f"BRD{uuid.uuid4().hex[:5].upper()}".translate(
        str.maketrans("01OIL", "ZYXWV")
    )
    world.committed.conn.execute(
        "update organizations set join_code = %s where id = %s",
        [code, org_id],
    )
    call = as_(me)
    assert call("POST", "/me/org", {"code": code}).is_success
    assert world.value(me, "leaderboard_opt_in_at") is None
    assert world.value(me, "leaderboard_nickname") is None
    assert my_name not in board(call)

    assert call("POST", "/me/leaderboard/nickname").is_success
    on_org = {"listed": True, "boardOrgId": org_id}
    assert call("PUT", "/me/leaderboard", on_org).is_success
    assert call("DELETE", "/me/org").is_success
    assert world.value(me, "leaderboard_opt_in_at") is None
    assert world.value(me, "leaderboard_nickname") is None
    assert my_name not in board(call)


# Agreeing to one board never lists the player on another: a page
# loaded before a move is refused
def test_stale_page_cannot_opt_in(as_, world):
    org_id, other = world.university(), world.university()
    me, _ = world.player(org_id, listed=False)
    call = as_(me)
    for shown in (None, other):
        res = call(
            "PUT", "/me/leaderboard", {"listed": True, "boardOrgId": shown}
        )
        assert error_of(res) == (409, "BOARD_CHANGED")
    assert world.value(me, "leaderboard_opt_in_at") is None


# A promoted player is unlisted, and stays so when demoted again
def test_role_change_unlists(as_, world):
    org_id = world.university()
    boss = world.account(org_id, "org_admin")
    me, my_name = world.player(org_id, 100)
    for role in ("author", "player"):
        res = as_(boss)("PATCH", f"/org/members/{me}", {"role": role})
        assert res.status_code == 200, res.text
        assert world.value(me, "leaderboard_opt_in_at") is None
    assert world.value(me, "leaderboard_nickname") == my_name
    assert my_name not in board(as_(boss))


# An org admin removing a student takes them off every board
def test_removal_unlists(as_, world):
    org_id = world.university()
    boss = world.account(org_id, "org_admin")
    me, my_name = world.player(org_id, 100)
    assert as_(boss)("DELETE", f"/org/members/{me}").status_code == 204
    assert world.value(me, "leaderboard_opt_in_at") is None
    assert my_name not in board(as_(me))


# A promotion that lands after sign-in was checked is refused cleanly
def test_promotion_during_opt_in(pool, world):
    me, _ = world.player(world.university(), listed=False)
    stale = Actor(me, "player", None)
    world.committed.conn.execute(
        "update users set role = 'author' where id = %s", [me]
    )
    with pytest.raises(DomainError) as refused:
        leaderboard.set_listed(pool, stale, True, None)
    assert refused.value.code == "FORBIDDEN"


# Even a direct write can't list someone who isn't a player
def test_database_refuses_listed_staff(admin):
    sql = (
        "update users set leaderboard_nickname = 'Calm Otter 100',"
        " leaderboard_opt_in_at = now() where id = %s"
    )
    assert error_code(admin, sql, [ADMIN_ID]) == CHECK_VIOLATION


# The database refuses free-text names and listing without a name
def test_database_checks(admin):
    sql = "update users set leaderboard_nickname = %s where id = %s"
    assert error_code(admin, sql, ["Dr Jane Smith", ADMIN_ID]) == (
        CHECK_VIOLATION
    )
    assert (
        error_code(
            admin,
            "update users set leaderboard_opt_in_at = now(),"
            " leaderboard_nickname = null where id = %s",
            [ADMIN_ID],
        )
        == CHECK_VIOLATION
    )


# --- Export and deletion ---


# The personal export carries the nickname and opt-in time
def test_personal_export(as_, world):
    me, my_name = world.player(None)
    data = as_(me)("GET", "/me/export").json()
    assert data["version"] == 4
    assert data["profile"]["leaderboardNickname"] == my_name
    assert data["profile"]["leaderboardOptInAt"] is not None


# The university's export carries the switch but no nicknames
def test_org_export(client, issuer, world):
    org_id = world.university()
    _, name = world.player(org_id)
    auth = issuer.auth(ADMIN_ID, claims={"amr": password_typed()})
    res = client.get(f"/admin/orgs/{org_id}/export", headers=auth)
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["version"] == 3
    assert data["organization"]["leaderboardEnabled"] is True
    assert len(data["members"]) == 1
    # The university sees its board, so a nickname beside an email would
    # unmask every player on it
    assert name not in res.text


# Deleting the account takes the player off the board for good
def test_deleted_account_leaves_the_board(as_, world):
    org_id = world.university()
    me, my_name = world.player(org_id, 100)
    viewer = world.account(org_id)
    assert my_name in board(as_(viewer))
    world.committed.conn.execute("select app_private.delete_account(%s)", [me])
    assert my_name not in board(as_(viewer))
    count = world.committed.conn.execute(
        "select count(*) as n from users where leaderboard_nickname = %s",
        [my_name],
    ).fetchone()["n"]
    assert count == 0
