// Author:      Wajid Ali Saleem Chaudhry
// Description: What to tell the user when a request fails, and which
//              failure to show when a page has several actions.

import { ApiError } from "./api.js"

// The API's own message for a refusal (4xx, written for users), else
// a generic line for anything unexpected
export function errorText(error) {
  if (error instanceof ApiError && error.status < 500) return error.message
  return "Something went wrong. Please try again."
}

// The error of the mutation started last, or null if that one has not
// failed: an earlier action's error no longer applies
export function latestError(mutations) {
  const latest = mutations.reduce((a, b) =>
    b.submittedAt >= a.submittedAt ? b : a,
  )
  return latest.isError ? latest.error : null
}
