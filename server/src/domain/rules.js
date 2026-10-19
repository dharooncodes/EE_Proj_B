// Author:      Wajid Ali Saleem Chaudhry
// Description: Game-balance numbers in one place (BUILD_PLAN §9).
//              Percentages are whole numbers so the maths stays exact.

// --- Points pool ---

// Points a case is worth on its first attempt
export const DIFFICULTY_POINTS = Object.freeze({
  easy: 500,
  medium: 1000,
  hard: 1500,
})

// Share of the full pool each attempt starts with (two retries)
export const ATTEMPT_PERCENT = Object.freeze({ 1: 100, 2: 75, 3: 50 })
export const MAX_ATTEMPTS = 3

// --- Costs (percent of the attempt's starting pool) ---

export const INVESTIGATION_POINTS_PERCENT = 5
export const QUESTION_POINTS_PERCENT = 15 // ARIA: 3x an investigation
export const QUESTION_MOVE_COST = 2

// --- Reward for a correct diagnosis ---

export const MOVE_BONUS_PERCENT = 2 // per move left unspent

// Multiplier on a correct answer; a wrong "certain" also burns a retry
export const CONFIDENCE_PERCENT = Object.freeze({
  unsure: 80,
  reasonably_confident: 100,
  certain: 120,
})
