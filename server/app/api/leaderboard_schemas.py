# Author:      Wajid Ali Saleem Chaudhry
# Description: Request and response shapes for the leaderboards. A row
#              carries no id, name or email (decision 41, S8).

from uuid import UUID

from pydantic import StrictBool

from app.api.schemas import ApiModel
from app.domain.leaderboard import Board, Period

# --- Requests ---


# List or hide yourself, naming the board the page showed (null = the
# public one). The nickname is never sent by a client.
class SetListed(ApiModel):
    listed: StrictBool
    board_org_id: UUID | None


# A university's board switch
class SetLeaderboard(ApiModel):
    enabled: StrictBool


# --- Responses ---


# One ranked player
class LeaderboardRow(ApiModel):
    rank: int
    nickname: str
    score: int
    is_me: bool


# A board for one period
class LeaderboardView(ApiModel):
    board: Board
    period: Period
    rows: list[LeaderboardRow]


# The caller's own nickname, listing and board
class LeaderboardSettings(ApiModel):
    nickname: str | None
    listed: bool
    board: Board
    board_org_id: UUID | None
    enabled: bool  # false while the university's board is off
