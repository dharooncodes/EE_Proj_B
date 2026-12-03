// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for role-based links and guards, and the profile
//              page (display name, joining and leaving a university).

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import {
  NORTHFIELD,
  PROFILE,
  profileAs,
  servePlayerApi,
} from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()

// Link names inside a header landmark or menu panel
const linkNames = (region) =>
  within(region)
    .getAllByRole("link")
    .map((link) => link.textContent)

describe("Header links by role", () => {
  // Everyone signed in gets the same main nav
  it("shows Cases, Leaderboard and History", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const nav = await screen.findByRole("navigation", { name: "Main" })
    expect(linkNames(nav)).toEqual(["Cases", "Leaderboard", "History"])
  })

  // Players get no Staff menu at all
  it("hides the Staff menu from players", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("button", { name: "Account menu" })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(screen.queryByRole("button", { name: "Staff" })).toBeNull()
  })

  // Each staff role's menu lists the pages it may open, in order
  it.each([
    ["author", ["Author"]],
    ["org_admin", ["Author", "Review", "Org"]],
    ["admin", ["Author", "Review", "Admin"]],
  ])("%s", async (role, staff) => {
    servePlayerApi({ profile: profileAs(role) })
    renderRoute("/disciplines", signedIn)
    // The menu appears once the profile has loaded
    await user.click(await screen.findByRole("button", { name: "Staff" }))
    const panel = screen.getByRole("group", { name: "Staff pages" })
    expect(linkNames(panel)).toEqual(staff)
  })
})

// What each staff page reads first, empty: these tests are about the
// guard, and the pages' own tests cover their data
const EMPTY_PAGE = { total: 0, page: 1, pageSize: 25 }
const STAFF_READS = {
  "/author": [http.get(apiUrl("/author/cases"), () => HttpResponse.json([]))],
  "/review": [http.get(apiUrl("/author/cases"), () => HttpResponse.json([]))],
  "/org": [
    http.get(apiUrl("/org"), () =>
      HttpResponse.json({
        ...NORTHFIELD,
        type: "university",
        joinCode: null,
        joinCodeRotatedAt: null,
        memberCount: 0,
        roleCounts: {},
        retentionIdleDays: null,
      }),
    ),
    http.get(apiUrl("/org/members"), () => HttpResponse.json([])),
  ],
  "/admin": [
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 0,
        users: {},
        cases: {},
        sessionsInProgress: 0,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([])),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: [], ...EMPTY_PAGE }),
    ),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], ...EMPTY_PAGE }),
    ),
  ],
}

describe("Role guards", () => {
  // Pages a role may not open look like any missing page
  it.each([
    ["player", "/author"],
    ["author", "/review"],
    ["author", "/org"],
    ["org_admin", "/admin"],
    ["admin", "/org"],
  ])("%s can't open %s", async (role, path) => {
    servePlayerApi({ profile: profileAs(role) })
    renderRoute(path, signedIn)
    expect(
      await screen.findByRole("heading", { name: "Not found" }),
    ).toBeInTheDocument()
  })

  // ...and the ones it may open load on demand
  it.each([
    ["author", "/author", /Your Cases/],
    ["org_admin", "/review", /Review Queue/],
    ["org_admin", "/org", /Partner Portal/],
    ["admin", "/admin", /Command Centre/],
  ])("%s opens %s", async (role, path, heading) => {
    servePlayerApi({ profile: profileAs(role) })
    server.use(...STAFF_READS[path])
    renderRoute(path, signedIn)
    expect(
      await screen.findByRole("heading", { level: 1, name: heading }),
    ).toBeInTheDocument()
  })

  // Signed-out visitors go to sign-in first, as for player pages
  it("sends signed-out visitors to sign in", async () => {
    const { router } = renderRoute("/admin")
    await waitFor(() =>
      expect(router.state.location.search).toContain("auth=login"),
    )
  })
})

describe("Profile", () => {
  // Email, role and the display name the player can change
  it("saves the display name", async () => {
    servePlayerApi()
    let sent
    server.use(
      http.patch(apiUrl("/me"), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...PROFILE, displayName: sent.displayName })
      }),
    )
    renderRoute("/profile", signedIn)
    expect(
      await screen.findByText("player@example.com · Player"),
    ).toBeInTheDocument()

    await user.type(screen.getByLabelText("Display name"), "  Dr Ada ")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByText("Saved.")).toBeInTheDocument()
    expect(sent).toEqual({ displayName: "Dr Ada" })
  })

  // A player joins with a code and then sees their membership
  it("joins a university", async () => {
    servePlayerApi()
    let sent
    server.use(
      http.post(apiUrl("/me/org"), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(profileAs("player"))
      }),
    )
    renderRoute("/profile", signedIn)
    await user.type(await screen.findByLabelText("Join code"), "nrth fd26")
    await user.click(screen.getByRole("button", { name: "Join" }))
    expect(
      await screen.findByText(/member of/, { exact: false }),
    ).toHaveTextContent(`member of ${NORTHFIELD.name}`)
    expect(sent).toEqual({ code: "nrth fd26" })
  })

  // A wrong code explains what to do
  it("reports a wrong code", async () => {
    servePlayerApi()
    server.use(
      http.post(apiUrl("/me/org"), () =>
        HttpResponse.json(
          {
            error: {
              code: "INVALID_CODE",
              message: "That code doesn't match a university",
            },
          },
          { status: 404 },
        ),
      ),
    )
    renderRoute("/profile", signedIn)
    await user.type(await screen.findByLabelText("Join code"), "ZZZZ-ZZZZ")
    await user.click(screen.getByRole("button", { name: "Join" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That code doesn't match a university Ask your university for the" +
        " current code.",
    )
  })

  // Leaving asks first, then shows the join form again
  it("leaves after confirming", async () => {
    servePlayerApi({ profile: profileAs("player") })
    server.use(http.delete(apiUrl("/me/org"), () => HttpResponse.json(PROFILE)))
    renderRoute("/profile", signedIn)
    await user.click(
      await screen.findByRole("button", { name: `Leave ${NORTHFIELD.name}` }),
    )
    const dialog = screen.getByRole("dialog", {
      name: `Leave ${NORTHFIELD.name}?`,
    })
    await user.click(within(dialog).getByRole("button", { name: "Leave" }))
    expect(await screen.findByLabelText("Join code")).toBeInTheDocument()
  })

  // Staff can't leave on their own
  it("tells staff their org is managed", async () => {
    servePlayerApi({ profile: profileAs("author") })
    renderRoute("/profile", signedIn)
    expect(await screen.findByText(/managed by an admin/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Leave/ })).toBeNull()
  })

  it("is accessible", async () => {
    servePlayerApi({ profile: profileAs("player") })
    const { container } = renderRoute("/profile", signedIn)
    await screen.findByRole("heading", { name: "University" })
    expect(await a11yViolations(container)).toEqual([])
  })
})
