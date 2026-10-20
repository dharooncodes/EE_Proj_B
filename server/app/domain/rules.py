# Author:      Wajid Ali Saleem Chaudhry
# Description: Game-balance numbers in one place (BUILD_PLAN §9).
#              Percentages are whole numbers so the maths stays exact.

from types import MappingProxyType

# --- Points pool ---

# Points a case is worth on its first attempt
DIFFICULTY_POINTS = MappingProxyType(
    {"easy": 500, "medium": 1000, "hard": 1500}
)

# Share of the full pool each attempt starts with (two retries)
ATTEMPT_PERCENT = MappingProxyType({1: 100, 2: 75, 3: 50})
MAX_ATTEMPTS = 3

# --- Costs (percent of the attempt's starting pool) ---

INVESTIGATION_POINTS_PERCENT = 5
QUESTION_POINTS_PERCENT = 15  # ARIA: 3x an investigation
QUESTION_MOVE_COST = 2

# --- Reward for a correct diagnosis ---

MOVE_BONUS_PERCENT = 2  # per move left unspent

# Multiplier on a correct answer; a wrong "certain" also burns a retry
CONFIDENCE_PERCENT = MappingProxyType(
    {"unsure": 80, "reasonably_confident": 100, "certain": 120}
)
