// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for configurable retention (H7) — the command
//              centre's period dialog, the partner portal's read-only
//              line, the period wording, and a11y.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { periodText } from "../lib/retention.js"
import { makeSession } from "../test/fakeAuth.js"
import { profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const UNI = {
  id: "o1",
  name: "Northfield University",
  type: "university",
  joinCode: "NRTH-FD26",
  memberCount: 3,
  retentionIdleDays: null,
  effectiveIdleDays: 730,
}

// The command centre with one university; returns what was saved
function serveAdmin(org = UNI) {
  servePlayerApi({ profile: profileAs("admin", { id: "o0", name: "DU" }) })
  const sent = []
  server.use(
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 1,
        users: {},
        cases: {},
        activeSessions: 0,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([org])),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], total: 0, page: 1, pageSize: 50 }),
    ),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: [], total: 0, page: 1, pageSize: 25 }),
    ),
    http.put(apiUrl("/admin/orgs/o1/retention"), async ({ request }) => {
      sent.push(await request.json())
      return HttpResponse.json({ ...org, members: [] })
    }),
  )
  return sent
}

// Open the command centre and the period dialog
async function openDialog() {
  renderRoute("/admin", signedIn)
  await user.click(
    await screen.findByRole("button", {
      name: `Change retention for ${UNI.name}`,
    }),
  )
  return screen.getByRole("dialog", { name: `Data retention for ${UNI.name}` })
}

describe("Retention periods", () => {
  // Whole years read as years; anything else in days
  it.each([
    [365, "1 year"],
    [730, "2 years"],
    [400, "400 days"],
  ])("words %i days", (days, text) => {
    expect(periodText(days)).toBe(text)
  })

  // A university on the default says so, and a new period is saved
  it("saves a university's own period", async () => {
    const sent = serveAdmin()
    const dialog = await openDialog()
    expect(screen.getByText("Default")).toBeInTheDocument()
    expect(
      within(dialog).queryByRole("button", { name: "Use platform default" }),
    ).toBeNull()
    const field = within(dialog).getByLabelText(/Days without activity/)
    await user.clear(field)
    await user.type(field, "1095")
    await user.click(
      within(dialog).getByRole("button", { name: "Save period" }),
    )
    await waitFor(() => expect(sent).toEqual([{ idleDays: 1095 }]))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  // The period already in force can't be saved again, and only a
  // shorter one is flagged
  it("flags a shorter period and ignores an unchanged one", async () => {
    serveAdmin()
    const dialog = await openDialog()
    const save = within(dialog).getByRole("button", { name: "Save period" })
    const note = within(dialog).getByRole("status")
    expect(save).toBeDisabled()
    expect(note).toBeEmptyDOMElement()
    const field = within(dialog).getByLabelText(/Days without activity/)
    await user.clear(field)
    await user.type(field, "365")
    expect(save).toBeEnabled()
    expect(note).toHaveTextContent("shorter than now")
  })

  // Outside one to six years can't be saved
  it.each(["364", "2191", "", "400.5"])("refuses %j days", async (typed) => {
    serveAdmin()
    const dialog = await openDialog()
    const field = within(dialog).getByLabelText(/Days without activity/)
    await user.clear(field)
    if (typed) await user.type(field, typed)
    expect(
      within(dialog).getByRole("button", { name: "Save period" }),
    ).toBeDisabled()
    expect(field).toHaveAttribute("aria-invalid", "true")
  })

  // A university with its own period can go back to the default
  it("resets to the platform default", async () => {
    const sent = serveAdmin({
      ...UNI,
      retentionIdleDays: 1095,
      effectiveIdleDays: 1095,
    })
    const dialog = await openDialog()
    expect(screen.getByText("Own period")).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole("button", { name: "Use platform default" }),
    )
    await waitFor(() => expect(sent).toEqual([{ idleDays: null }]))
  })

  // The API's refusal is announced and the dialog stays open
  it("shows the API's message when refused", async () => {
    serveAdmin()
    server.use(
      http.put(apiUrl("/admin/orgs/o1/retention"), () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Organisation not found" } },
          { status: 404 },
        ),
      ),
    )
    const dialog = await openDialog()
    const field = within(dialog).getByLabelText(/Days without activity/)
    await user.clear(field)
    await user.type(field, "1095")
    await user.click(
      within(dialog).getByRole("button", { name: "Save period" }),
    )
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Organisation not found",
    )
  })

  // The open dialog has no automatic accessibility violations
  it("has no a11y violations", async () => {
    serveAdmin()
    const dialog = await openDialog()
    expect(await a11yViolations(dialog)).toEqual([])
  })

  // The university sees its period but can't change it
  it("shows the period read-only in the partner portal", async () => {
    servePlayerApi({ profile: profileAs("org_admin", UNI) })
    server.use(
      http.get(apiUrl("/org"), () =>
        HttpResponse.json({
          ...UNI,
          joinCodeRotatedAt: null,
          roleCounts: {},
          effectiveIdleDays: 1095,
        }),
      ),
      http.get(apiUrl("/org/members"), () => HttpResponse.json([])),
    )
    renderRoute("/org", signedIn)
    const heading = await screen.findByRole("heading", {
      name: "Data retention",
    })
    const section = heading.closest("section")
    expect(section).toHaveTextContent("deleted after 3 years without activity")
    expect(within(section).queryByRole("button")).toBeNull()
  })
})
