// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for university offboarding in the command centre
//              (H2) — export download, the typed-name delete, the
//              password step for a stale sign-in, errors, and a11y.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, delay, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { orgExportFileName } from "../lib/download.js"
import { counted } from "../lib/plural.js"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { PROFILE, profileAs, servePlayerApi } from "../test/fixtures.js"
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
  UNI,
]
const SUMMARY = {
  name: UNI.name,
  members: 3,
  cases: 2,
  attemptsOnCases: 7,
}

// An error reply in the API's shape
const apiError = (status, code, message = code) =>
  HttpResponse.json({ error: { code, message } }, { status })

// jsdom has no object URLs and doesn't follow link clicks; record them
let saved
beforeEach(() => {
  saved = []
  URL.createObjectURL = vi.fn(() => "blob:org")
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function recordClick() {
      saved.push(this.download)
    },
  )
})
afterEach(() => vi.restoreAllMocks())

// The command centre's API, with DELETE /admin/orgs/:id answered by
// `deletes` in turn; returns the bodies the client sent
function serveAdmin(...deletes) {
  servePlayerApi({ profile: profileAs("admin", { id: "o0", name: "DU" }) })
  const sent = []
  server.use(
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 2,
        users: { admin: 1, player: 3 },
        cases: {},
        sessionsInProgress: 0,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json(ORGS)),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], total: 0, page: 1, pageSize: 50 }),
    ),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: [], total: 0, page: 1, pageSize: 25 }),
    ),
    http.get(apiUrl("/admin/orgs/o1/export"), () =>
      HttpResponse.json({ format: "diagnosis-unknown-org-export" }),
    ),
    http.delete(apiUrl("/admin/orgs/o1"), async ({ request }) => {
      sent.push(await request.json())
      const reply = deletes[Math.min(sent.length - 1, deletes.length - 1)]
      return reply()
    }),
  )
  return sent
}

// Open the command centre and the delete dialog; returns the dialog
async function openDelete() {
  renderRoute("/admin", signedIn)
  await user.click(
    await screen.findByRole("button", { name: `Delete ${UNI.name}` }),
  )
  return screen.getByRole("dialog", { name: `Delete ${UNI.name}?` })
}

// Type the name and press delete
async function confirmDelete(dialog, name = UNI.name) {
  await user.type(within(dialog).getByLabelText(/to confirm/), name)
  await user.click(
    within(dialog).getByRole("button", { name: "Delete university" }),
  )
}

describe("University offboarding", () => {
  // The internal org has no export or delete buttons
  it("offers the actions on universities only", async () => {
    serveAdmin()
    renderRoute("/admin", signedIn)
    await screen.findByRole("button", { name: `Export ${UNI.name}` })
    expect(
      screen.queryByRole("button", { name: "Delete Diagnosis Unknown" }),
    ).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Export Diagnosis Unknown" }),
    ).toBeNull()
  })

  // Export saves the university's file
  it("downloads the export", async () => {
    serveAdmin()
    renderRoute("/admin", signedIn)
    await user.click(
      await screen.findByRole("button", { name: `Export ${UNI.name}` }),
    )
    await vi.waitFor(() => expect(saved).toEqual([orgExportFileName("o1")]))
  })

  // Delete stays off until the exact name is typed, then reports
  // what went
  it("deletes after the exact name is typed", async () => {
    const sent = serveAdmin(() => HttpResponse.json(SUMMARY))
    const dialog = await openDelete()
    expect(dialog).toHaveTextContent("This can't be undone.")
    expect(dialog).toHaveTextContent(
      "all 3 member accounts, with their attempts and notes",
    )
    const button = within(dialog).getByRole("button", {
      name: "Delete university",
    })
    await user.type(
      within(dialog).getByLabelText(/to confirm/),
      "northfield university",
    )
    expect(button).toBeDisabled()
    await user.clear(within(dialog).getByLabelText(/to confirm/))
    await confirmDelete(dialog)

    expect(await screen.findByText(/^Deleted Northfield/)).toHaveTextContent(
      "Deleted Northfield University: 3 members, 2 cases and 7 attempts",
    )
    expect(sent).toEqual([{ confirmName: UNI.name }])
  })

  // The refetched list no longer has the row the dialog was in
  it("confirms the deletion when the row goes", async () => {
    serveAdmin(() => {
      server.use(
        http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([ORGS[0]])),
        // Slower than the list, so the row goes before every refetch ends
        http.get(apiUrl("/admin/audit"), async () => {
          await delay(200)
          return HttpResponse.json({
            events: [],
            total: 0,
            page: 1,
            pageSize: 50,
          })
        }),
      )
      return HttpResponse.json(SUMMARY)
    })
    await confirmDelete(await openDelete())
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: `Delete ${UNI.name}` }),
      ).toBeNull(),
    )
    expect(await screen.findByText(/^Deleted Northfield/)).toBeVisible()
  })

  // One of something is not "1 somethings"
  it("counts in the singular", () => {
    expect(counted(1, "member")).toBe("1 member")
    expect(counted(0, "case")).toBe("0 cases")
    expect(counted(7, "attempt")).toBe("7 attempts")
  })

  // A stale sign-in asks for the password, then deletes
  it("asks for the password again when the sign-in is old", async () => {
    const sent = serveAdmin(
      () => apiError(403, "REAUTH_REQUIRED", "Enter your password again"),
      () => HttpResponse.json(SUMMARY),
    )
    const dialog = await openDelete()
    await confirmDelete(dialog)

    const password = await within(dialog).findByLabelText("Password")
    expect(dialog).toHaveTextContent(
      `enter your password again to delete ${UNI.name}`,
    )
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
    await user.type(password, "diagnosis-local")
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm and delete" }),
    )

    expect(await screen.findByText(/^Deleted Northfield/)).toHaveTextContent(
      "Deleted Northfield University",
    )
    expect(fakeAuth.signInWithPassword).toHaveBeenCalledWith({
      email: PROFILE.email,
      password: "diagnosis-local",
      options: { captchaToken: "captcha-ok" },
    })
    expect(sent).toHaveLength(2)
  })

  // A refusal shows the API's message and keeps the dialog open
  it("shows the API's message when refused", async () => {
    serveAdmin(() =>
      apiError(
        400,
        "CONFIRMATION_MISMATCH",
        "Type the organisation's exact name to delete it",
      ),
    )
    const dialog = await openDelete()
    await confirmDelete(dialog)
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "exact name",
    )
  })

  // The open dialog has no automatic accessibility violations
  it("has no a11y violations", async () => {
    serveAdmin()
    const dialog = await openDelete()
    expect(await a11yViolations(dialog)).toEqual([])
  })
})
