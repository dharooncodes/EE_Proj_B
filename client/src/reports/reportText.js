// Author:      Wajid Ali Saleem Chaudhry
// Description: Report categories in words (H5), in the order the
//              report form offers them.

export const REPORT_CATEGORIES = [
  ["clinical_error", "Clinical error"],
  ["wording", "Wording or typo"],
  ["technical", "Something didn't work"],
  ["inappropriate", "Inappropriate content"],
  ["other", "Something else"],
]

export const CATEGORY_LABELS = Object.fromEntries(REPORT_CATEGORIES)

export const DETAILS_MAX = 1000 // case_reports.details limit
export const NOTE_MAX = 500 // case_reports.resolution_note limit
