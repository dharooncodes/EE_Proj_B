// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the player-page guard and session handling —
//              redirect, profile creation, expiry and sign-out.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it } from "vitest"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { servePlayerApi } from "../test/fixtures.js"
import { renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { TERMS_VERSION } from "../content/legal.js"

// The body POST /me sends once both boxes are ticked
const CREATED = {
  acceptedTerms: true,
  termsVersion: TERMS_VERSION,
  confirmedMinAge: 18,
}

const PROFILE = { id: "u1", role: "player", organizationId: null }
const NO_PROFILE = {
  error: { code: "PROFILE_REQUIRED", message: "Create a profile" },
}

// The pages behind the guard load their data; each test's own /me
// handler, added later, wins over the one served here
beforeEach(() => servePlayerApi())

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
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(auth).toBe("Bearer test-token")
  })

  // Accepted at sign-up: the profile is created without asking
  it("creates the profile on first login", async () => {
    const created = profileApi()
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(created).toEqual([CREATED])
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

    await userEvent.click(
      screen.getByRole("checkbox", { name: /accept the disclaimer/ }),
    )
    expect(proceed).toBeDisabled()
    await userEvent.click(
      screen.getByRole("checkbox", { name: "I am 18 or over." }),
    )
    await userEvent.click(proceed)
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(created).toEqual([CREATED])
  })

  // Signed up on older terms: asked again before the profile exists
  it("asks again when the terms changed since sign-up", async () => {
    const created = profileApi()
    const session = makeSession()
    session.user.user_metadata.terms_version = "2026-01-01"
    renderRoute("/disciplines", { session })
    await screen.findByRole("button", { name: "Continue" })
    expect(created).toEqual([])
  })

  // A profile on older terms (L1): asked again at the server's minimum
  // age, with a way out, and the page once accepted
  it("asks a signed-in user to accept changed terms", async () => {
    const accepted = []
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json({
          ...PROFILE,
          email: "p@example.com",
          minAge: 21,
          needsTermsAcceptance: accepted.length === 0,
        }),
      ),
      http.post(apiUrl("/me/accept-terms"), async ({ request }) => {
        accepted.push(await request.json())
        return HttpResponse.json({ ...PROFILE, needsTermsAcceptance: false })
      }),
    )
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: "Our terms have changed" })
    screen.getByRole("button", { name: "Download my data" })
    screen.getByRole("button", { name: "Delete account" })

    await userEvent.click(
      screen.getByRole("checkbox", { name: /accept the disclaimer/ }),
    )
    await userEvent.click(
      screen.getByRole("checkbox", { name: "I am 21 or over." }),
    )
    await userEvent.click(screen.getByRole("button", { name: "Continue" }))
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(accepted).toEqual([{ ...CREATED, confirmedMinAge: 21 }])
  })

  // The server's minimum is higher than the one shown: say so, no profile
  it("explains an age refusal", async () => {
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json(
          { error: { code: "PROFILE_REQUIRED", message: "No profile" } },
          { status: 403 },
        ),
      ),
      http.post(apiUrl("/me"), () =>
        HttpResponse.json(
          {
            error: {
              code: "AGE_REQUIREMENT",
              message: "You must be 21 or over to use Diagnosis Unknown",
            },
          },
          { status: 403 },
        ),
      ),
    )
    renderRoute("/disciplines", { session: makeSession() })
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You must be 21 or over",
    )
    screen.getByRole("button", { name: "Continue" })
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

  // Supabase refuses to refresh the session: nobody signed out, so say
  // why the page went away, on the sign-in modal that covers it
  it("explains a session that ends by itself", async () => {
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    act(() => fakeAuth.setSession(null))
    const dialog = await screen.findByRole("dialog", { name: "Sign in" })
    within(dialog).getByText("Your session expired. Please sign in again.")
  })

  // Another tab signed out: its message and Supabase's event may come
  // in either order, and neither order may look like an expiry
  it.each([["before"], ["after"]])(
    "doesn't call another tab's sign-out an expiry (%s)",
    async (order) => {
      const other = new BroadcastChannel("diagnosis-unknown-session-ended")
      try {
        renderRoute("/disciplines", { session: makeSession() })
        await screen.findByRole("heading", { name: /Pick your specialty/ })
        // Let a message posted by the other tab arrive
        const tell = () =>
          act(async () => {
            other.postMessage(null)
            await new Promise((resolve) => setTimeout(resolve, 50))
          })
        if (order === "before") await tell()
        act(() => fakeAuth.setSession(null))
        await screen.findByRole("dialog", { name: "Sign in" })
        if (order === "after") await tell()
        expect(screen.queryByText(/Your session expired/)).toBeNull()
      } finally {
        other.close()
      }
    },
  )

  // Open the account menu on a profile whose name the API reports;
  // returns the query client
  async function openMenuAs(displayName) {
    server.use(
      http.get(apiUrl("/me"), () =>
        HttpResponse.json({ ...PROFILE, displayName }),
      ),
    )
    const { queryClient } = renderRoute("/disciplines", {
      session: makeSession(),
    })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }))
    await screen.findByText(displayName)
    await waitFor(() =>
      expect(queryClient.getQueryData(["disciplines"])).toBeDefined(),
    )
    return queryClient
  }

  // Another tab can swap the user with no SIGNED_OUT reaching this one
  it("drops cached data when the user changes", async () => {
    const queryClient = await openMenuAs("First User")
    // Held back, so only cached data could be on screen
    const held = Promise.withResolvers()
    server.use(
      http.get(apiUrl("/me"), async () => {
        await held.promise
        return HttpResponse.json(PROFILE)
      }),
    )
    try {
      act(() => fakeAuth.setSession(makeSession({ id: "someone-else" })))
      await waitFor(() => expect(screen.queryByText("First User")).toBeNull())
      expect(queryClient.getQueryData(["me"])).toBeUndefined()
      expect(queryClient.getQueryData(["disciplines"])).toBeUndefined()
    } finally {
      held.resolve()
    }
  })

  // A save the first user started must not land in the second's cache,
  // whether it works (new profile) or fails (put the old one back)
  it.each([[200], [500]])(
    "ignores the last user's save finishing late (%s)",
    async (status) => {
      const queryClient = await openMenuAs("First User")
      const held = Promise.withResolvers()
      let answered = false
      server.use(
        http.patch(apiUrl("/me/settings"), async () => {
          await held.promise
          answered = true
          return HttpResponse.json(
            { ...PROFILE, displayName: "First User" },
            { status },
          )
        }),
      )
      try {
        await userEvent.click(
          screen.getByRole("button", { name: "Pause animation" }),
        )
        await screen.findByRole("button", { name: "Play animation" })
        server.use(
          http.get(apiUrl("/me"), () =>
            HttpResponse.json({ ...PROFILE, displayName: "Second User" }),
          ),
        )
        act(() => fakeAuth.setSession(makeSession({ id: "someone-else" })))
        await screen.findByText("Second User")
      } finally {
        held.resolve()
      }
      await waitFor(() => expect(answered).toBe(true))
      // Time for the reply to reach the page, if anything lets it
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
      expect(queryClient.getQueryData(["me"])).toMatchObject({
        displayName: "Second User",
      })
      expect(screen.queryByText("First User")).toBeNull()
    },
  )

  // The new session is stored a moment before this tab hears of it
  it("doesn't use another user's token before the switch", async () => {
    await openMenuAs("First User")
    let auth = "unset"
    server.use(
      http.patch(apiUrl("/me/settings"), ({ request }) => {
        auth = request.headers.get("Authorization")
        return new HttpResponse(null, { status: 401 })
      }),
    )
    fakeAuth.session = makeSession({ id: "someone-else" })
    await userEvent.click(
      screen.getByRole("button", { name: "Pause animation" }),
    )
    await waitFor(() => expect(auth).toBeNull())
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // Same user, new token: the open page must not be torn down
  it.each([["TOKEN_REFRESHED"], ["MFA_CHALLENGE_VERIFIED"], ["SIGNED_IN"]])(
    "keeps cached data on %s for the same user",
    async (event) => {
      const queryClient = await openMenuAs("First User")
      act(() => fakeAuth.setSession(makeSession(), event))
      expect(queryClient.getQueryData(["me"])).toMatchObject({
        displayName: "First User",
      })
      expect(screen.getByText("First User")).toBeInTheDocument()
      screen.getByRole("heading", { name: /Pick your specialty/ })
    },
  )

  // Signing out here tells the other tabs that it was on purpose
  it("tells other tabs about a sign-out", async () => {
    const other = new BroadcastChannel("diagnosis-unknown-session-ended")
    const heard = []
    other.onmessage = (event) => heard.push(event.data)
    try {
      renderRoute("/disciplines", { session: makeSession() })
      await userEvent.click(
        await screen.findByRole("button", { name: "Account menu" }),
      )
      await userEvent.click(
        await screen.findByRole("button", { name: "Sign Out" }),
      )
      await waitFor(() => expect(heard).toEqual([null]))
      expect(screen.queryByText(/Your session expired/)).toBeNull()
    } finally {
      other.close()
    }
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
