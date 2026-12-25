// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the API wrapper — token header, JSON
//              handling, error mapping, the 401 hook and replies
//              that arrive after another user signs in.

import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { apiUrl, server } from "../test/server.js"
import { ApiError, api, configureApi } from "./api.js"

const onUnauthorized = vi.fn()

beforeEach(() => {
  configureApi({
    getToken: async () => "tok-123",
    getUser: () => null,
    onUnauthorized,
  })
})

describe("api when another user signs in", () => {
  // GET /me as user a, with userAtReply signed in by the time the
  // server answers; how the call ended ("pending" if it didn't in time)
  async function askThen(userAtReply, reply, wait = 200) {
    let user = "a"
    configureApi({ getUser: () => user })
    server.use(
      http.get(apiUrl("/me"), () => {
        user = userAtReply
        return reply()
      }),
    )
    onUnauthorized.mockClear()
    return Promise.race([
      api("/me").then(
        () => "resolved",
        () => "rejected",
      ),
      new Promise((resolve) => setTimeout(resolve, wait, "pending")),
    ])
  }

  const REPLIES = {
    success: () => HttpResponse.json({ id: "a" }),
    failure: () => new HttpResponse(null, { status: 500 }),
    "network error": () => HttpResponse.error(),
    401: () => new HttpResponse(null, { status: 401 }),
  }

  // Neither the caller's handlers nor the 401 hook may run
  it.each(Object.keys(REPLIES))("drops a late %s", async (kind) => {
    expect(await askThen("b", REPLIES[kind])).toBe("pending")
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  // The same user throughout: replies and the 401 hook work as usual
  it("keeps replies for the same user", async () => {
    expect(await askThen("a", REPLIES.success, 3000)).toBe("resolved")
    expect(await askThen("a", REPLIES[401], 3000)).toBe("rejected")
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })

  // Swapped while the token was being fetched: it would be b's token
  it("doesn't send the request with the next user's token", async () => {
    let user = "a"
    let sent = false
    server.use(
      http.post(apiUrl("/sessions"), () => {
        sent = true
        return HttpResponse.json({})
      }),
    )
    configureApi({
      getUser: () => user,
      getToken: async () => {
        user = "b"
        return "b-token"
      },
    })
    api("/sessions", { method: "POST", body: {} })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(sent).toBe(false)
  })
})

describe("api rate limits", () => {
  // A 429 keeps the server's message, which says how long to wait
  it("passes the wait on to the user", async () => {
    server.use(
      http.post(apiUrl("/sessions"), () =>
        HttpResponse.json(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Too many requests — try again in 12 seconds.",
            },
          },
          { status: 429, headers: { "Retry-After": "12" } },
        ),
      ),
    )
    const error = await api("/sessions", { method: "POST", body: {} }).catch(
      (thrown) => thrown,
    )
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 429,
      code: "RATE_LIMITED",
      message: "Too many requests — try again in 12 seconds.",
    })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })
})

describe("api", () => {
  // Sends the bearer token and returns the parsed body
  it("adds the token and parses JSON", async () => {
    let auth
    server.use(
      http.get(apiUrl("/cases"), ({ request }) => {
        auth = request.headers.get("Authorization")
        return HttpResponse.json([{ id: "c1" }])
      }),
    )
    await expect(api("/cases")).resolves.toEqual([{ id: "c1" }])
    expect(auth).toBe("Bearer tok-123")
  })

  // Signed-out callers send no Authorization header at all
  it("omits the header without a token", async () => {
    configureApi({ getToken: async () => null })
    let auth = "unset"
    server.use(
      http.get(apiUrl("/health"), ({ request }) => {
        auth = request.headers.get("Authorization")
        return HttpResponse.json({ ok: true })
      }),
    )
    await api("/health")
    expect(auth).toBeNull()
  })

  // Bodies go out as JSON with the right content type
  it("posts JSON", async () => {
    let received
    server.use(
      http.post(apiUrl("/sessions"), async ({ request }) => {
        received = {
          type: request.headers.get("Content-Type"),
          body: await request.json(),
        }
        return HttpResponse.json({ id: "s1" }, { status: 201 })
      }),
    )
    await api("/sessions", { method: "POST", body: { caseId: "c1" } })
    expect(received).toEqual({
      type: "application/json",
      body: { caseId: "c1" },
    })
  })

  // 204 No Content resolves to null
  it("returns null for 204", async () => {
    server.use(
      http.delete(
        apiUrl("/sessions/s1/notes/n1"),
        () => new HttpResponse(null, { status: 204 }),
      ),
    )
    await expect(
      api("/sessions/s1/notes/n1", { method: "DELETE" }),
    ).resolves.toBeNull()
  })

  // The API's { error: { code, message } } becomes an ApiError
  it("maps error bodies", async () => {
    server.use(
      http.get(apiUrl("/cases/x"), () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Case not found" } },
          { status: 404 },
        ),
      ),
    )
    const error = await api("/cases/x").catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 404,
      code: "NOT_FOUND",
      message: "Case not found",
    })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  // A non-JSON failure (e.g. a proxy error page) still maps cleanly
  it("handles non-JSON errors", async () => {
    server.use(
      http.get(
        apiUrl("/cases"),
        () => new HttpResponse("Bad Gateway", { status: 502 }),
      ),
    )
    await expect(api("/cases")).rejects.toMatchObject({
      status: 502,
      code: "UNKNOWN",
    })
  })

  // Already signed out when it was sent: not a session expiring
  it("doesn't report a 401 sent without a token", async () => {
    configureApi({ getToken: async () => null, onUnauthorized })
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json(
          { error: { code: "UNAUTHENTICATED", message: "Sign in" } },
          { status: 401 },
        ),
      ),
    )
    onUnauthorized.mockClear()
    await expect(api("/me")).rejects.toMatchObject({ status: 401 })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  // 401 tells the auth layer, then still rejects
  it("reports 401s", async () => {
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json(
          { error: { code: "UNAUTHENTICATED", message: "Expired" } },
          { status: 401 },
        ),
      ),
    )
    await expect(api("/me")).rejects.toMatchObject({ status: 401 })
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })
})
