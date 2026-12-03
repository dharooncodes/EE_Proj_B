// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the query retry policy and the refetch of
//              the profile when the terms change mid-session.

import { describe, expect, it } from "vitest"
import { ApiError } from "./api.js"
import { createQueryClient, shouldRetry } from "./queryClient.js"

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

describe("terms changed mid-session", () => {
  // Any query refused with TERMS_OUTDATED marks the profile stale, so
  // the guard reloads it and shows the accept screen (L1)
  it("invalidates the profile", async () => {
    const client = createQueryClient()
    client.setQueryData(["me"], { id: "u1" })
    await client
      .fetchQuery({
        queryKey: ["cases"],
        queryFn: () => {
          throw new ApiError(403, "TERMS_OUTDATED", "Accept the terms")
        },
      })
      .catch(() => {})
    expect(client.getQueryState(["me"]).isInvalidated).toBe(true)
  })

  // Only the profile itself: ["me", "stats"] would fail the same way
  // and refetch in a loop
  it("leaves other /me queries alone", async () => {
    const client = createQueryClient()
    client.setQueryData(["me", "stats"], { played: 1 })
    await client
      .fetchQuery({
        queryKey: ["cases"],
        queryFn: () => {
          throw new ApiError(403, "TERMS_OUTDATED", "Accept the terms")
        },
      })
      .catch(() => {})
    expect(client.getQueryState(["me", "stats"]).isInvalidated).toBe(false)
  })

  // Other refusals leave the profile alone
  it("ignores other errors", async () => {
    const client = createQueryClient()
    client.setQueryData(["me"], { id: "u1" })
    await client
      .fetchQuery({
        queryKey: ["cases"],
        queryFn: () => {
          throw new ApiError(403, "FORBIDDEN", "No")
        },
      })
      .catch(() => {})
    expect(client.getQueryState(["me"]).isInvalidated).toBe(false)
  })
})
