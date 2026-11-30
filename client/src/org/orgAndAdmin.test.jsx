// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the org admin's partner portal and the
//              internal admins' command centre.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { PROFILE, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const ORG = { id: "o1", name: "Northfield University" }

// An error reply in the API's shape
const apiError = (status, code, message) =>
  HttpResponse.json({ error: { code, message } }, { status })

// --- Partner portal ---

const OWN_ORG = {
  id: "o1",
  name: ORG.name,
  type: "university",
  joinCode: "NRTH-FD26",
  joinCodeRotatedAt: null,
  memberCount: 4,
  roleCounts: { org_admin: 2, author: 1, player: 1 },
  retentionIdleDays: null,
  effectiveIdleDays: 730,
  leaderboardEnabled: false,
}

// Members as GET /org/members returns them; "u1" is the caller
const MEMBERS = [
  {
    id: PROFILE.id,
    name: "Prof. Ruth Okafor",
    email: "orgadmin@example.com",
    displayName: "Prof. Ruth Okafor",
    role: "org_admin",
    joinedAt: null,
  },
  {
    id: "u2",
    name: "Dr. Other Admin",
    email: "other@example.com",
    displayName: "Dr. Other Admin",
    role: "org_admin",
    joinedAt: null,
  },
  {
    id: "u3",
    name: "Mia Member",
    email: "mia@example.com",
    displayName: "Mia Member",
    role: "player",
    joinedAt: "2026-11-01T10:00:00Z",
  },
]

// The portal's API; returns what the client sent
function servePortal() {
  servePlayerApi({ profile: profileAs("org_admin", ORG) })
  const sent = { roles: [], removed: [] }
  server.use(
    http.get(apiUrl("/org"), () => HttpResponse.json(OWN_ORG)),
    http.get(apiUrl("/org/members"), () => HttpResponse.json(MEMBERS)),
    http.post(apiUrl("/org/join-code"), () =>
      HttpResponse.json({
        ...OWN_ORG,
        joinCode: "QWER-TY23",
        joinCodeRotatedAt: "2026-11-03T12:00:00Z",
      }),
    ),
    http.patch(apiUrl("/org/members/:id"), async ({ params, request }) => {
      sent.roles.push([params.id, await request.json()])
      return HttpResponse.json({ ...MEMBERS[2], role: "author" })
    }),
    http.delete(apiUrl("/org/members/:id"), ({ params }) => {
      sent.removed.push(params.id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  return sent
}

describe("Partner portal", () => {
  // The code can be copied, and rotated after confirming
  it("copies and rotates the join code", async () => {
    servePortal()
    renderRoute("/org", signedIn)
    expect(await screen.findByText("NRTH-FD26")).toBeInTheDocument()
    expect(
      screen.getByText("Members", { selector: "dt" }).nextSibling,
    ).toHaveTextContent("4")

    await user.click(screen.getByRole("button", { name: "Copy" }))
    expect(await navigator.clipboard.readText()).toBe("NRTH-FD26")
    expect(screen.getByText("Copied.")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Rotate code" }))
    const dialog = screen.getByRole("dialog", {
      name: "Rotate the join code?",
    })
    await user.click(within(dialog).getByRole("button", { name: "Rotate" }))
    expect(await screen.findByText("QWER-TY23")).toBeInTheDocument()
    expect(screen.getByText(/Last changed/)).toBeInTheDocument()
  })

  // Players and authors can be changed; you and other org admins can't
  it("manages members", async () => {
    const sent = servePortal()
    renderRoute("/org", signedIn)
    const mia = await screen.findByLabelText("Role of Mia Member")
    expect(screen.queryByLabelText("Role of Prof. Ruth Okafor")).toBeNull()
    expect(screen.queryByLabelText("Role of Dr. Other Admin")).toBeNull()
    expect(screen.getByText("(you)")).toBeInTheDocument()

    await user.selectOptions(mia, "author")
    await waitFor(() =>
      expect(sent.roles).toEqual([["u3", { role: "author" }]]),
    )

    await user.click(screen.getByRole("button", { name: "Remove Mia Member" }))
    const dialog = screen.getByRole("dialog", { name: "Remove Mia Member?" })
    await user.click(within(dialog).getByRole("button", { name: "Remove" }))
    await waitFor(() => expect(sent.removed).toEqual(["u3"]))
  })

  // A refused change is explained on the row
  it("reports a refused role change", async () => {
    servePortal()
    server.use(
      http.patch(apiUrl("/org/members/:id"), () =>
        apiError(403, "FORBIDDEN", "Only an admin can change this role"),
      ),
    )
    renderRoute("/org", signedIn)
    await user.selectOptions(
      await screen.findByLabelText("Role of Mia Member"),
      "author",
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Only an admin can change this role",
    )
  })

  // Off until the admin switches it on
  it("turns the class leaderboard on", async () => {
    servePortal()
    const sent = []
    server.use(
      http.put(apiUrl("/org/leaderboard"), async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json({ ...OWN_ORG, leaderboardEnabled: true })
      }),
    )
    renderRoute("/org", signedIn)
    const board = await screen.findByRole("switch", {
      name: "Class leaderboard",
    })
    expect(board).not.toBeChecked()
    await user.click(board)
    await waitFor(() => expect(board).toBeChecked())
    expect(sent).toEqual([{ enabled: true }])
  })

  it("is accessible", async () => {
    servePortal()
    const { container } = renderRoute("/org", signedIn)
    await screen.findByLabelText("Role of Mia Member")
    expect(await a11yViolations(container)).toEqual([])
  })
})

// --- Command centre ---

const ORGS = [
  {
    id: "o0",
    name: "Diagnosis Unknown",
    type: "internal",
    joinCode: null,
    memberCount: 1,
    retentionIdleDays: null,
    effectiveIdleDays: 730,
  },
  {
    ...ORG,
    type: "university",
    joinCode: "NRTH-FD26",
    memberCount: 3,
    retentionIdleDays: null,
    effectiveIdleDays: 730,
  },
]

// A page of GET /admin/users
const usersPage = (users, total = users.length, page = 1) => ({
  users,
  total,
  page,
  pageSize: 25,
})

const ADA = {
  id: "u9",
  email: "ada@example.com",
  displayName: "Ada Lovelace",
  role: "player",
  organization: null,
}

// The command centre's API; returns what the client sent
function serveAdmin({ total = 2 } = {}) {
  servePlayerApi({ profile: profileAs("admin", { id: "o0", name: "DU" }) })
  const sent = { searches: [], created: [], placed: [] }
  server.use(
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 2,
        users: { admin: 1, author: 2, player: 5 },
        cases: { published: 3, draft: 1 },
        activeSessions: 4,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json(ORGS)),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], total: 0, page: 1, pageSize: 50 }),
    ),
    http.get(apiUrl("/admin/users"), ({ request }) => {
      sent.searches.push(new URL(request.url).search)
      const me = {
        id: PROFILE.id,
        email: "admin@example.com",
        displayName: "Dev Admin",
        role: "admin",
        organization: { id: "o0", name: "Diagnosis Unknown" },
      }
      return HttpResponse.json(usersPage([me, ADA], total))
    }),
    http.post(apiUrl("/admin/orgs"), async ({ request }) => {
      const body = await request.json()
      sent.created.push(body)
      return HttpResponse.json(
        { ...ORGS[1], id: "o5", name: body.name, joinCode: "EAST-GT45" },
        { status: 201 },
      )
    }),
    http.patch(apiUrl("/admin/users/:id"), async ({ params, request }) => {
      sent.placed.push([params.id, await request.json()])
      return HttpResponse.json(PROFILE)
    }),
  )
  return sent
}

describe("Command centre", () => {
  // Counts add up per tile, with the breakdown underneath
  it("shows platform counts", async () => {
    serveAdmin()
    renderRoute("/admin", signedIn)
    const users = (await screen.findByText("Users", { selector: "dt" }))
      .parentElement
    expect(users).toHaveTextContent("8")
    expect(users).toHaveTextContent(
      "1 admin · 0 org admins · 2 authors · 5 players",
    )
    const cases = screen.getByText("Cases", { selector: "dt" }).parentElement
    expect(cases).toHaveTextContent("1 draft · 0 in review · 3 published")
    expect(
      screen.getByText("Attempts in progress").parentElement,
    ).toHaveTextContent("4")
  })

  // A university is provisioned and its join code shown
  it("provisions an organisation", async () => {
    const sent = serveAdmin()
    renderRoute("/admin", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Provision organisation" }),
    )
    const dialog = screen.getByRole("dialog", {
      name: "Provision organisation",
    })
    const create = within(dialog).getByRole("button", { name: "Create" })
    expect(create).toBeDisabled()
    await user.type(
      within(dialog).getByLabelText("University name"),
      " Eastgate ",
    )
    await user.type(
      within(dialog).getByLabelText(/First org admin/),
      "ruth@example.com",
    )
    await user.click(create)
    expect(await within(dialog).findByText("EAST-GT45")).toBeInTheDocument()
    expect(sent.created).toEqual([
      { name: "Eastgate", orgAdminEmail: "ruth@example.com" },
    ])
  })

  // Without an email, no org admin is asked for
  it("provisions without an org admin", async () => {
    const sent = serveAdmin()
    renderRoute("/admin", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Provision organisation" }),
    )
    const dialog = screen.getByRole("dialog", {
      name: "Provision organisation",
    })
    await user.type(within(dialog).getByLabelText("University name"), "West")
    await user.click(within(dialog).getByRole("button", { name: "Create" }))
    await within(dialog).findByText("EAST-GT45")
    expect(sent.created).toEqual([{ name: "West", orgAdminEmail: null }])
  })

  // An unknown email is explained in the dialog
  it("reports an unknown org admin email", async () => {
    serveAdmin()
    server.use(
      http.post(apiUrl("/admin/orgs"), () =>
        apiError(404, "EMAIL_NOT_FOUND", "No account has that email"),
      ),
    )
    renderRoute("/admin", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Provision organisation" }),
    )
    const dialog = screen.getByRole("dialog", {
      name: "Provision organisation",
    })
    await user.type(within(dialog).getByLabelText("University name"), "X")
    await user.click(within(dialog).getByRole("button", { name: "Create" }))
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "No account has that email",
    )
  })

  // Search and paging ask the server; a user is placed with Save
  it("searches, pages and places users", async () => {
    const sent = serveAdmin({ total: 30 })
    renderRoute("/admin", signedIn)
    await screen.findByText("Page 1 of 2 · 30 users")

    await user.type(
      screen.getByLabelText("Search users by email or name"),
      " ada ",
    )
    await user.click(screen.getByRole("button", { name: "Search" }))
    await waitFor(() => expect(sent.searches).toContain("?page=1&q=ada"))
    const userPages = screen.getByRole("navigation", { name: "User pages" })
    await user.click(within(userPages).getByRole("button", { name: "Next" }))
    await waitFor(() => expect(sent.searches).toContain("?page=2&q=ada"))

    // Your own row can't be changed
    expect(screen.getByLabelText("Role of Dev Admin")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Save Dev Admin" })).toBeNull()

    const save = screen.getByRole("button", { name: "Save Ada Lovelace" })
    expect(save).toBeDisabled()
    await user.selectOptions(
      screen.getByLabelText("Role of Ada Lovelace"),
      "author",
    )
    await user.selectOptions(
      screen.getByLabelText("Organisation of Ada Lovelace"),
      "o1",
    )
    await user.click(save)
    await waitFor(() =>
      expect(sent.placed).toEqual([
        ["u9", { role: "author", organizationId: "o1" }],
      ]),
    )
  })

  // "No organisation" goes to the server as null
  it("places a user with no organisation", async () => {
    const sent = serveAdmin()
    renderRoute("/admin", signedIn)
    await user.selectOptions(
      await screen.findByLabelText("Role of Ada Lovelace"),
      "author",
    )
    await user.click(screen.getByRole("button", { name: "Save Ada Lovelace" }))
    await waitFor(() =>
      expect(sent.placed).toEqual([
        ["u9", { role: "author", organizationId: null }],
      ]),
    )
  })

  // A refused placement is explained on the row
  it("reports a refused placement", async () => {
    serveAdmin()
    server.use(
      http.patch(apiUrl("/admin/users/:id"), () =>
        apiError(
          400,
          "INVALID_ROLE",
          "A player can't belong to an internal org",
        ),
      ),
    )
    renderRoute("/admin", signedIn)
    await user.selectOptions(
      await screen.findByLabelText("Organisation of Ada Lovelace"),
      "o0",
    )
    await user.click(screen.getByRole("button", { name: "Save Ada Lovelace" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A player can't belong to an internal org",
    )
  })

  it("is accessible", async () => {
    serveAdmin()
    const { container } = renderRoute("/admin", signedIn)
    await screen.findByLabelText("Role of Ada Lovelace")
    await screen.findByRole("heading", { name: "Organisations" })
    expect(await a11yViolations(container)).toEqual([])
  })
})
