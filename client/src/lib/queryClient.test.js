// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the query retry policy.

import { describe, expect, it } from "vitest"
import { ApiError } from "./api.js"
import { shouldRetry } from "./queryClient.js"

describe("shouldRetry", () => {
  // Client errors are final
  it.each([400, 401, 403, 404, 409])("never retries %i", (status) => {
    expect(shouldRetry(0, new ApiError(status, "X", "x"))).toBe(false)
  })

  // Server and network errors get two more tries
  it.each([
    ["a 503", new ApiError(503, "X", "x")],
    ["a network error", new TypeError("Failed to fetch")],
  ])("retries %s twice", (_label, error) => {
    expect(shouldRetry(0, error)).toBe(true)
    expect(shouldRetry(1, error)).toBe(true)
    expect(shouldRetry(2, error)).toBe(false)
  })
})
