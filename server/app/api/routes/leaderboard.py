# Author:      Wajid Ali Saleem Chaudhry
# Description: Leaderboards (compliance M1): the caller's board and
#              their own nickname and listing. There is no way to ask
#              for another organisation's board.

from fastapi import APIRouter, Depends
from psycopg_pool import ConnectionPool

from app.api.deps import current_user, get_pool
from app.api.leaderboard_schemas import (
    LeaderboardSettings,
    LeaderboardView,
    SetListed,
)
from app.domain.leaderboard import Period
from app.domain.models import Actor
from app.services import leaderboard

router = APIRouter()

User = Depends(current_user)
Pool = Depends(get_pool)


# The top of the caller's board, all-time or the last 30 days
@router.get("/leaderboard", response_model=LeaderboardView)
def read_leaderboard(
    period: Period = "all",
    user: Actor = User,
    pool: ConnectionPool = Pool,
):
    return leaderboard.read_board(pool, user, period)


# The caller's nickname, listing and board
@router.get("/me/leaderboard", response_model=LeaderboardSettings)
def read_settings(user: Actor = User, pool: ConnectionPool = Pool):
    return leaderboard.my_settings(pool, user)


# Roll a new generated nickname (players only); takes no body
@router.post("/me/leaderboard/nickname", response_model=LeaderboardSettings)
def roll_nickname(user: Actor = User, pool: ConnectionPool = Pool):
    return leaderboard.new_nickname(pool, user)


# List or hide the caller (players only)
@router.put("/me/leaderboard", response_model=LeaderboardSettings)
def set_listed(
    body: SetListed, user: Actor = User, pool: ConnectionPool = Pool
):
    return leaderboard.set_listed(pool, user, body.listed, body.board_org_id)
