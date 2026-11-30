# Author:      Wajid Ali Saleem Chaudhry
# Description: Leaderboard rules (compliance M1): which board a user
#              sees, who can be listed and what each period covers.

from datetime import datetime, timedelta
from typing import Literal

from app.domain.errors import DomainError
from app.domain.models import Actor, Id, Org

Board = Literal["public", "org"]
Period = Literal["all", "30d"]

# How far back the "last 30 days" board reaches (decision 39)
RECENT = timedelta(days=30)
# Rows shown; the viewer's own row is added if it falls below these
TOP_ROWS = 50


# The board a user belongs to. Students and university staff see their
# university's; everyone else, internal admins included, the public one
# (decision 37). org is the user's organisation, or None.
def board_for(user: Actor, org: Org | None) -> Board:
    if user.role == "admin" or org is None or org.type != "university":
        return "public"
    return "org"


# Raise unless this board is open; the public board always is
def check_board_open(board: Board, org_enabled: bool) -> None:
    if board == "org" and not org_enabled:
        raise DomainError(
            "LEADERBOARD_OFF",
            "Your university hasn't turned its leaderboard on",
        )


# Only players are ever ranked (decision 41)
def check_can_be_listed(user: Actor) -> None:
    if user.role != "player":
        raise DomainError("FORBIDDEN", "Only players appear on leaderboards")


# Listing needs a generated nickname first (decision 40)
def check_has_nickname(nickname: str | None) -> None:
    if nickname is None:
        raise DomainError("NICKNAME_REQUIRED", "Get a nickname first")


# Raise unless the board the player agreed to appear on (its org; None
# = public) is still theirs: they may have moved since the page loaded
def check_same_audience(shown: Id | None, current: Id | None) -> None:
    if shown != current:
        raise DomainError(
            "BOARD_CHANGED",
            "Your leaderboard has changed. Check it and choose again",
        )


# The earliest submission a period counts; None counts everything
def period_start(period: Period, now: datetime) -> datetime | None:
    return now - RECENT if period == "30d" else None
