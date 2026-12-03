// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for two-step sign-in around the staff pages (M4):
//              the command centre's column and reset, its audit row,
//              the university admin's callout and the Profile link.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { PROFILE, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { describe as describeEvent } from "./auditText.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const RESET_ADA = "Reset two-step sign-in for Ada Lovelace"

// An error reply in the API's shape
const apiError = (status, code, message = code) =>
  HttpResponse.json({ error: { code, message } }, { status })

// A user list row
const person = (id, name, role, mfaEnrolled) => ({
  id,
  email: `${id}@example.com`,
  displayName: name,
  role,
  organization: null,
  mfaEnrolled,
})

const USERS = [
  person(PROFILE.id, "Dev Admin", "admin", true),
  person("u9", "Ada Lovelace", "player", true),
  person("u8", "Bob Byte", "player", false),
]

// A successful reset reply
const DONE = () => HttpResponse.json({ factors: 1, sessions: 2 })

// The command centre's API, with the reset answered by `resets` in
// turn; returns the ids the client asked to reset
function serveAdmin(...resets) {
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
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([])),
    http.get(apiUrl("/admin/audit"), () =>
      HttpResponse.json({ events: [], total: 0, page: 1, pageSize: 50 }),
    ),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: USERS, total: 3, page: 1, pageSize: 25 }),
    ),
    http.post(apiUrl("/admin/users/:id/mfa-reset"), ({ params }) => {
      sent.push(params.id)
      return resets[Math.min(sent.length - 1, resets.length - 1)]()
    }),
  )
  return sent
}

// Open the command centre and Ada's reset dialog; returns the dialog
async function openReset() {
  renderRoute("/admin", signedIn)
  await user.click(await screen.findByRole("button", { name: RESET_ADA }))
  return screen.getByRole("dialog", {
    name: "Reset two-step sign-in for Ada Lovelace?",
  })
}

// Press the dialog's reset button
const confirmReset = (dialog) =>
  user.click(
    within(dialog).getByRole("button", { name: "Reset two-step sign-in" }),
  )

// The table row naming this person
const rowOf = (name) => screen.getByText(name).closest("tr")

describe("the command centre's two-step column", () => {
  // Everyone shows On or Off; only others who are On can be reset
  it("shows who has it and offers a reset", async () => {
    serveAdmin(DONE)
    renderRoute("/admin", signedIn)
    await screen.findByRole("button", { name: RESET_ADA })
    expect(within(rowOf("Bob Byte")).getByText("Off")).toBeVisible()
    expect(within(rowOf("Ada Lovelace")).getByText("On")).toBeVisible()
    expect(within(rowOf("Dev Admin")).getByText("On")).toBeVisible()
    expect(
      screen.getAllByRole("button", { name: /^Reset two-step/ }),
    ).toHaveLength(1)
  })

  // Nothing is sent until the dialog's button
  it("resets after confirming", async () => {
    const sent = serveAdmin(DONE)
    const dialog = await openReset()
    expect(dialog).toHaveTextContent("Check it is really them first")
    expect(sent).toEqual([])
    await confirmReset(dialog)
    expect(
      await screen.findByText("Two-step sign-in was reset for Ada Lovelace."),
    ).toHaveAttribute("role", "status")
    expect(
      screen.getByText("Two-step sign-in was reset for Ada Lovelace."),
    ).toHaveFocus()
    expect(sent).toEqual(["u9"])
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  // Cancel sends nothing
  it("does nothing when cancelled", async () => {
    const sent = serveAdmin(DONE)
    const dialog = await openReset()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(sent).toEqual([])
  })

  // A stale sign-in asks for the password, then resets
  it("asks for the password again when the sign-in is old", async () => {
    const sent = serveAdmin(() => apiError(403, "REAUTH_REQUIRED"), DONE)
    const dialog = await openReset()
    await confirmReset(dialog)
    await user.type(
      await within(dialog).findByLabelText("Password"),
      "diagnosis-local",
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm and reset" }),
    )
    await waitFor(() => expect(sent).toEqual(["u9", "u9"]))
    expect(fakeAuth.signInWithPassword).toHaveBeenCalled()
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // A refusal is explained and the dialog stays
  it("shows why a reset was refused", async () => {
    serveAdmin(() =>
      apiError(
        409,
        "MFA_NOT_SET_UP",
        "They don't have two-step sign-in set up",
      ),
    )
    const dialog = await openReset()
    await confirmReset(dialog)
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "They don't have two-step sign-in set up",
    )
  })

  // The open dialog has no automatic accessibility violations
  it("has no a11y violations", async () => {
    serveAdmin(DONE)
    const dialog = await openReset()
    expect(await a11yViolations(dialog)).toEqual([])
  })

  // The audit row reads in words
  it("describes the audit row", () => {
    const summary = { factors: 1, sessions: 2 }
    expect(describeEvent({ action: "mfa.reset", summary })).toEqual([
      "Reset two-step sign-in",
      "1 authenticator removed, 2 sessions ended",
    ])
  })
})

// The partner portal for this profile
function servePortal(profile) {
  servePlayerApi({ profile })
  server.use(
    http.get(apiUrl("/org"), () =>
      HttpResponse.json({
        id: "o1",
        name: "Northfield University",
        type: "university",
        joinCode: "NRTH-FD26",
        joinCodeRotatedAt: null,
        memberCount: 1,
        roleCounts: { org_admin: 1 },
        retentionIdleDays: null,
        effectiveIdleDays: 730,
        leaderboardEnabled: false,
      }),
    ),
    http.get(apiUrl("/org/members"), () => HttpResponse.json([])),
  )
}

const CALLOUT_LINK = { name: "Set up two-step sign-in" }

describe("the university admin's callout", () => {
  // An org admin without it is pointed at Profile
  it("links to the setup until it is done", async () => {
    servePortal(profileAs("org_admin"))
    renderRoute("/org", signedIn)
    expect(await screen.findByRole("link", CALLOUT_LINK)).toHaveAttribute(
      "href",
      "/profile#two-step",
    )
  })

  // Once set up there is nothing to ask
  it("is gone once it is set up", async () => {
    servePortal({ ...profileAs("org_admin"), mfaEnrolled: true })
    renderRoute("/org", signedIn)
    await screen.findByRole("heading", { name: "Members" })
    expect(screen.queryByRole("link", CALLOUT_LINK)).toBeNull()
  })
})

describe("the link to #two-step", () => {
  // Following it moves focus (and the scroll) to the section
  it("focuses the section", async () => {
    servePlayerApi({ profile: profileAs("org_admin") })
    renderRoute("/profile#two-step", signedIn)
    await waitFor(() =>
      expect(
        screen.getByRole("region", { name: "Two-step sign-in" }),
      ).toHaveFocus(),
    )
  })
})
