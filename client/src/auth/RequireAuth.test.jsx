// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the player-page guard and session handling —
//              redirect, profile creation, expiry and sign-out.

import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const PROFILE = { id: "u1", role: "player", organizationId: null }
const NO_PROFILE = {
  error: { code: "PROFILE_REQUIRED", message: "Create a profile" },
}

// GET /me answers with no profile until POST /me creates one; returns
// the POST bodies received
function profileApi() {
  const created = []
  server.use(
    http.get(apiUrl("/me"), () =>
      created.length
        ? HttpResponse.json(PROFILE)
        : HttpResponse.json(NO_PROFILE, { status: 403 }),
    ),
    http.post(apiUrl("/me"), async ({ request }) => {
      created.push(await request.json())
      return HttpResponse.json(PROFILE, { status: 201 })
    }),
  )
  return created
}

describe("RequireAuth", () => {
  // Signed out: back to the landing page with sign-in open
  it("sends visitors to sign in", async () => {
    const { router } = renderRoute("/disciplines")
    await screen.findByRole("dialog", { name: "Sign in" })
    expect(router.state.location.pathname).toBe("/")
    expect(router.state.location.search).toBe("?auth=login&next=%2Fdisciplines")
  })

  // Existing profile: straight to the page, with the token attached
  it("shows the page with a profile", async () => {
    let auth
    server.use(
      http.get(apiUrl("/me"), ({ request }) => {
        auth = request.headers.get("Authorization")
        return HttpResponse.json(PROFILE)
      }),
    )
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: /Clinical Disciplines/ })
    expect(auth).toBe("Bearer test-token")
  })

  // Accepted at sign-up: the profile is created without asking
  it("creates the profile on first login", async () => {
    const created = profileApi()
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: /Clinical Disciplines/ })
    expect(created).toEqual([{ acceptedTerms: true }])
  })

  // Never accepted: must tick the box first (S22)
  it("asks for terms when sign-up did not record them", async () => {
    const created = profileApi()
    renderRoute("/disciplines", {
      session: makeSession({ accepted: false }),
    })
    const proceed = await screen.findByRole("button", { name: "Continue" })
    expect(proceed).toBeDisabled()
    expect(created).toEqual([])

    await userEvent.click(screen.getByRole("checkbox"))
    await userEvent.click(proceed)
    await screen.findByRole("heading", { name: /Clinical Disciplines/ })
    expect(created).toEqual([{ acceptedTerms: true }])
  })
})

describe("session", () => {
  // A 401 from the API signs out locally and explains why
  it("handles an expired session", async () => {
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json(
          { error: { code: "UNAUTHENTICATED", message: "Expired" } },
          { status: 401 },
        ),
      ),
    )
    const { router } = renderRoute("/disciplines", {
      session: makeSession(),
    })
    await screen.findByText("Your session expired. Please sign in again.")
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "local" })
    expect(router.state.location.pathname).toBe("/")
  })

  // Sign Out (in the account menu) ends the session and leaves the
  // player pages
  it("signs out from the header", async () => {
    server.use(http.get(apiUrl("/me"), () => HttpResponse.json(PROFILE)))
    const { router } = renderRoute("/disciplines", {
      session: makeSession(),
    })
    await userEvent.click(
      await screen.findByRole("button", { name: "Account menu" }),
    )
    await userEvent.click(
      await screen.findByRole("button", { name: "Sign Out" }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe("/"))
    screen.getByRole("link", { name: "Register / Sign In" })
  })
})
