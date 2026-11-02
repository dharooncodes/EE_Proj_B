// Author:      Wajid Ali Saleem Chaudhry
// Description: What to tell the user when a request fails.

import { ApiError } from "./api.js"

// The API's own message for a refusal (4xx, written for users), else
// a generic line for anything unexpected
export function errorText(error) {
  if (error instanceof ApiError && error.status < 500) return error.message
  return "Something went wrong. Please try again."
}
