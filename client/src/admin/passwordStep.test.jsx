// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the password step in the command centre —
//              saving a role, provisioning with an org admin and
//              exporting a university each ask, then carry on.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { orgExportFileName } from "../lib/download.js"
import {
  fakeAuth,
  makeFactor,
  makeSession,
  setFactors,
  setOwesCode,
} from "../test/fakeAuth.js"
import { profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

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
const ADA = {
  id: "u9",
  email: "ada@example.com",
  displayName: "Ada Lovelace",
  role: "player",
  organization: { id: UNI.id, name: UNI.name },
  mfaEnrolled: true,
}

// The API's refusal of a sign-in that is too old
const STALE = () =>
  HttpResponse.json(
    { error: { code: "REAUTH_REQUIRED", message: "Password again" } },
    { status: 403 },
  )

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

// Open the command centre with the three actions answered by `replies`
// in turn; returns the bodies the client sent (null for an export)
async function openCentre(...replies) {
  servePlayerApi({ profile: profileAs("admin", { id: "o0", name: "DU" }) })
  const sent = []
  // Record the request and give the next reply
  const answer = async ({ request }) => {
    sent.push(request.method === "GET" ? null : await request.json())
    return replies[Math.min(sent.length, replies.length) - 1]()
  }
  server.use(
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 1,
        users: {},
        cases: {},
        activeSessions: 0,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([UNI])),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], total: 0, page: 1, pageSize: 50 }),
    ),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: [ADA], total: 1, page: 1, pageSize: 25 }),
    ),
    http.patch(apiUrl("/admin/users/u9"), answer),
    http.post(apiUrl("/admin/orgs"), answer),
    http.get(apiUrl("/admin/orgs/o1/export"), answer),
  )
  renderRoute("/admin", { session: makeSession() })
  await screen.findByRole("button", { name: "Save Ada Lovelace" })
  return sent
}

// The open password dialog
const passwordDialog = () =>
  screen.findByRole("dialog", { name: "Enter your password" })

// Type the password, pass the CAPTCHA and press the confirm button
async function enterPassword(dialog, confirmLabel) {
  await user.type(
    await within(dialog).findByLabelText("Password"),
    "diagnosis-local",
  )
  await user.click(
    within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
  )
  await user.click(within(dialog).getByRole("button", { name: confirmLabel }))
}

// Choose org admin for Ada and press Save
async function promoteAda() {
  await user.selectOptions(
    screen.getByLabelText("Role of Ada Lovelace"),
    "org_admin",
  )
  await user.click(screen.getByRole("button", { name: "Save Ada Lovelace" }))
}

// The new session after a password sign-in, which owes a code
function signInOwingCode() {
  setOwesCode(true)
  fakeAuth.setSession(makeSession(), "SIGNED_IN")
  return { data: {}, error: null }
}

// A promise and the function that settles it
function deferred() {
  let resolve
  const promise = new Promise((settle) => (resolve = settle))
  return { promise, resolve }
}

// The full-page code screen
const codeScreen = () =>
  screen.findByRole("heading", { name: "Two-step sign-in", level: 1 })

describe("the password step for an admin with an authenticator", () => {
  beforeEach(() => {
    setFactors([makeFactor()])
    fakeAuth.signInWithPassword.mockImplementation(async () =>
      signInOwingCode(),
    )
  })

  // Password, then code, and only then the change
  it("saves the role after the code", async () => {
    const sent = await openCentre(STALE, () => HttpResponse.json({}))
    await promoteAda()
    const dialog = await passwordDialog()
    await enterPassword(dialog, "Confirm and save")
    const code = await within(dialog).findByLabelText(/code/i)
    expect(sent).toHaveLength(1)
    await user.type(code, "123456")
    await user.click(
      within(dialog).getByRole("button", { name: "Verify code" }),
    )
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ role: "org_admin", organizationId: "o1" })
  })

  // Cancel wins over a code that is accepted afterwards
  it("changes nothing when cancelled during the code check", async () => {
    const sent = await openCentre(STALE, () => HttpResponse.json({}))
    const { promise, resolve } = deferred()
    fakeAuth.mfa.challengeAndVerify.mockReturnValue(promise)
    await promoteAda()
    const dialog = await passwordDialog()
    await enterPassword(dialog, "Confirm and save")
    await user.type(await within(dialog).findByLabelText(/code/i), "123456")
    await user.click(
      within(dialog).getByRole("button", { name: "Verify code" }),
    )
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await act(async () => {
      setOwesCode(false)
      resolve({ data: {}, error: null })
      await new Promise((done) => setTimeout(done, 50))
    })
    expect(sent).toHaveLength(1)
  })

  // The new session still owes its code, so the full screen asks
  it("asks for the code when closed during the password check", async () => {
    const sent = await openCentre(STALE, () => HttpResponse.json({}))
    const { promise, resolve } = deferred()
    fakeAuth.signInWithPassword.mockReturnValue(promise)
    await promoteAda()
    const dialog = await passwordDialog()
    await enterPassword(dialog, "Confirm and save")
    await user.click(within(dialog).getByRole("button", { name: "Close" }))
    await act(async () => resolve(signInOwingCode()))
    expect(await codeScreen()).toBeVisible()
    expect(sent).toHaveLength(1)
  })
})

describe("the password step in the command centre", () => {
  // The same change is sent again after the password
  it("asks before saving an admin role, then saves it", async () => {
    const sent = await openCentre(STALE, () => HttpResponse.json({}))
    await promoteAda()
    const dialog = await passwordDialog()
    expect(dialog).toHaveTextContent(
      "password again to change the role or organisation of Ada Lovelace",
    )
    expect(screen.queryByRole("alert")).toBeNull()
    expect(await a11yViolations(dialog)).toEqual([])

    await enterPassword(dialog, "Confirm and save")
    const change = { role: "org_admin", organizationId: "o1" }
    await waitFor(() => expect(sent).toEqual([change, change]))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // Cancel sends nothing more, keeps the choice and restores focus
  it("goes back to the row when cancelled", async () => {
    const sent = await openCentre(STALE)
    await promoteAda()
    const dialog = await passwordDialog()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(sent).toHaveLength(1)
    expect(screen.getByLabelText("Role of Ada Lovelace")).toHaveValue(
      "org_admin",
    )
    expect(
      screen.getByRole("button", { name: "Save Ada Lovelace" }),
    ).toHaveFocus()
  })

  // What was typed in the form survives the password step
  it("asks before provisioning with an org admin", async () => {
    const sent = await openCentre(STALE, () =>
      HttpResponse.json(
        { name: "Eastgate", joinCode: "EAST-GT26" },
        { status: 201 },
      ),
    )
    await user.click(
      screen.getByRole("button", { name: "Provision organisation" }),
    )
    const dialog = screen.getByRole("dialog", {
      name: "Provision organisation",
    })
    await user.type(
      within(dialog).getByLabelText("University name"),
      "Eastgate",
    )
    await user.type(within(dialog).getByLabelText(/First org admin/), ADA.email)
    await user.click(within(dialog).getByRole("button", { name: "Create" }))
    await enterPassword(dialog, "Confirm and create")

    expect(await within(dialog).findByText("EAST-GT26")).toBeVisible()
    const body = { name: "Eastgate", orgAdminEmail: ADA.email }
    expect(sent).toEqual([body, body])
  })

  // The file is saved once, after the password
  it("asks before exporting a university", async () => {
    const sent = await openCentre(STALE, () => HttpResponse.json({}))
    await user.click(screen.getByRole("button", { name: `Export ${UNI.name}` }))
    const dialog = await passwordDialog()
    expect(dialog).toHaveTextContent(`again to export ${UNI.name}`)
    expect(saved).toEqual([])
    await enterPassword(dialog, "Confirm and export")
    await waitFor(() => expect(saved).toEqual([orgExportFileName("o1")]))
    expect(sent).toHaveLength(2)
    expect(
      screen.getByRole("button", { name: `Export ${UNI.name}` }),
    ).toHaveFocus()
  })
})
