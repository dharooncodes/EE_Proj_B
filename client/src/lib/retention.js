// Author:      Wajid Ali Saleem Chaudhry
// Description: Account retention periods in words, and the limits a
//              university's own period must stay within (H7).

import { counted } from "./plural.js"

// Mirror the server's bounds; the database is what enforces them
export const IDLE_DAYS_MIN = 365
export const IDLE_DAYS_MAX = 2190

// "1 year", "3 years", or in days when not a whole number of years
export const periodText = (days) =>
  days % 365 === 0 ? counted(days / 365, "year") : counted(days, "day")
