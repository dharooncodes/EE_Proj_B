# Author:      Wajid Ali Saleem Chaudhry
# Description: Tests for the leaderboard rules (M1).

from datetime import UTC, datetime, timedelta

import pytest

from app.domain.leaderboard import (
    board_for,
    check_board_open,
    check_can_be_listed,
    check_has_nickname,
    check_same_audience,
    period_start,
)
from app.domain.models import Actor, Org
from tests.domain.helpers import raises_domain

UNIVERSITY = Org("u1", "university")
INTERNAL = Org("int", "internal")


# Students and university staff get their university's board; no org,
# the internal org and internal admins get the public one
@pytest.mark.parametrize(
    ("role", "org", "board"),
    [
        ("player", None, "public"),
        ("player", UNIVERSITY, "org"),
        ("author", UNIVERSITY, "org"),
        ("org_admin", UNIVERSITY, "org"),
        ("author", INTERNAL, "public"),
        ("admin", INTERNAL, "public"),
        ("admin", UNIVERSITY, "public"),
    ],
)
def test_board_for(role, org, board):
    assert board_for(Actor("a", role, org and org.id), org) == board


# Only a switched-off university board is closed
def test_check_board_open():
    check_board_open("public", False)
    check_board_open("org", True)
    with raises_domain("LEADERBOARD_OFF"):
        check_board_open("org", False)


# Players can be listed; staff never
def test_check_can_be_listed():
    check_can_be_listed(Actor("a", "player", None))
    for role in ("author", "org_admin", "admin"):
        with raises_domain("FORBIDDEN"):
            check_can_be_listed(Actor("a", role, "u1"))


# Listing needs a nickname
def test_check_has_nickname():
    check_has_nickname("Calm Otter 100")
    with raises_domain("NICKNAME_REQUIRED"):
        check_has_nickname(None)


# The board shown must still be the player's board
def test_check_same_audience():
    check_same_audience(None, None)
    check_same_audience("u1", "u1")
    for shown, current in ((None, "u1"), ("u1", None), ("u1", "u2")):
        with raises_domain("BOARD_CHANGED"):
            check_same_audience(shown, current)


# "30d" reaches back thirty days; "all" has no start
def test_period_start():
    now = datetime(2026, 12, 1, tzinfo=UTC)
    assert period_start("all", now) is None
    assert period_start("30d", now) == now - timedelta(days=30)
