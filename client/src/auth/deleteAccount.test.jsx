// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for deleting an account from the profile page
//              (S21) — the confirm dialog, the password + CAPTCHA step
//              for a stale sign-in, errors, and the "deleted" message.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { PROFILE, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()

// An API error reply
const failure = (status, code, message = code) =>
  HttpResponse.json({ error: { code, message } }, { status })

// Answer DELETE /me with these replies in turn; returns the call count
function serveDeletes(...replies) {
  const calls = { count: 0 }
  server.use(
    http.delete(apiUrl("/me"), () => {
      const reply = replies[Math.min(calls.count, replies.length - 1)]
      calls.count += 1
      return reply()
    }),
  )
  return calls
}

// Open the profile page and the delete dialog; returns the dialog
async function openDialog(profile = PROFILE) {
  servePlayerApi({ profile })
  renderRoute("/profile", signedIn)
  await user.click(
    await screen.findByRole("button", { name: "Delete account" }),
  )
  return screen.getByRole("dialog", { name: "Delete your account?" })
}

// Type the confirm word and press delete
async function confirmDelete(dialog) {
  await user.type(within(dialog).getByLabelText(/Type delete/), "delete")
  await user.click(
    within(dialog).getByRole("button", { name: "Delete my account" }),
  )
}

describe("Delete account", () => {
  // The dialog says what goes and what stays before anything happens
  it("explains the consequences and needs the word typed", async () => {
    const dialog = await openDialog()
    expect(dialog).toHaveTextContent("This can't be undone.")
    expect(dialog).toHaveTextContent("your case attempts and scores")
    expect(dialog).toHaveTextContent("“Deleted user”")
    expect(dialog).toHaveTextContent("other devices")
    const button = within(dialog).getByRole("button", {
      name: "Delete my account",
    })
    expect(button).toBeDisabled()
    await user.type(within(dialog).getByLabelText(/Type delete/), "Delete ")
    expect(button).toBeEnabled()
  })

  // Only org admins are told their university may lose its admin
  it("warns an org admin about their university", async () => {
    const dialog = await openDialog(profileAs("org_admin"))
    expect(dialog).toHaveTextContent("only org admin")
  })

  it("doesn't mention org admins to players", async () => {
    const dialog = await openDialog()
    expect(dialog).not.toHaveTextContent("only org admin")
  })

  // Cancel closes it without a request
  it("cancels", async () => {
    const calls = serveDeletes(() => new HttpResponse(null, { status: 204 }))
    const dialog = await openDialog()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(dialog).not.toBeVisible()
    expect(calls.count).toBe(0)
  })

  // Success: signed out, on the landing page, told why
  it("deletes, signs out and says so", async () => {
    serveDeletes(() => new HttpResponse(null, { status: 204 }))
    const dialog = await openDialog()
    await confirmDelete(dialog)
    expect(
      await screen.findByText("This account has been deleted."),
    ).toBeInTheDocument()
    expect(fakeAuth.signOut).toHaveBeenCalled()
    expect(fakeAuth.session).toBeNull()
  })

  // A stale sign-in asks for the password (and CAPTCHA), then deletes
  it("asks for the password again when the sign-in is old", async () => {
    const calls = serveDeletes(
      () => failure(403, "REAUTH_REQUIRED", "Enter your password again"),
      () => new HttpResponse(null, { status: 204 }),
    )
    const dialog = await openDialog()
    await confirmDelete(dialog)

    const password = await within(dialog).findByLabelText("Password")
    // A 403 must not sign the user out
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
    const submit = within(dialog).getByRole("button", {
      name: "Confirm and delete",
    })
    expect(submit).toBeDisabled()

    await user.type(password, "diagnosis-local")
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(submit)

    expect(
      await screen.findByText("This account has been deleted."),
    ).toBeInTheDocument()
    expect(fakeAuth.signInWithPassword).toHaveBeenCalledWith({
      email: PROFILE.email,
      password: "diagnosis-local",
      options: { captchaToken: "captcha-ok" },
    })
    expect(calls.count).toBe(2)
  })

  // A wrong password is reported and nothing is deleted
  it("reports a wrong password", async () => {
    const calls = serveDeletes(() => failure(403, "REAUTH_REQUIRED"))
    fakeAuth.signInWithPassword.mockResolvedValue({
      data: {},
      error: { code: "invalid_credentials", message: "x" },
    })
    const dialog = await openDialog()
    await confirmDelete(dialog)
    await user.type(await within(dialog).findByLabelText("Password"), "nope")
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Confirm and delete" }),
    )
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Wrong email or password.",
    )
    expect(calls.count).toBe(1)
  })

  // An expired CAPTCHA is announced and must be done again
  it("announces an expired CAPTCHA", async () => {
    serveDeletes(() => failure(403, "REAUTH_REQUIRED"))
    const dialog = await openDialog()
    await confirmDelete(dialog)
    await user.type(await within(dialog).findByLabelText("Password"), "pw")
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Expire CAPTCHA" }),
    )
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "The human check expired",
    )
    expect(
      within(dialog).getByRole("button", { name: "Confirm and delete" }),
    ).toBeDisabled()
  })

  // The last internal admin is told what to do instead
  it("explains why the last admin can't delete", async () => {
    const message =
      "You're the only internal admin. Make another user an internal" +
      " admin before deleting your account."
    serveDeletes(() => failure(409, "LAST_ADMIN", message))
    const dialog = await openDialog(profileAs("admin"))
    await confirmDelete(dialog)
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(message)
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  it("is accessible, including the password step", async () => {
    serveDeletes(() => failure(403, "REAUTH_REQUIRED"))
    const dialog = await openDialog()
    expect(await a11yViolations(dialog)).toEqual([])
    await confirmDelete(dialog)
    await within(dialog).findByLabelText("Password")
    expect(await a11yViolations(dialog)).toEqual([])
  })
})

describe("Deleted elsewhere", () => {
  // Another device deleted the account: say so, not "session expired"
  it("tells the user the account was deleted", async () => {
    servePlayerApi()
    server.use(
      http.get(apiUrl("/me"), () =>
        failure(401, "ACCOUNT_DELETED", "This account has been deleted"),
      ),
    )
    renderRoute("/profile", signedIn)
    expect(
      await screen.findByText("This account has been deleted."),
    ).toBeInTheDocument()
    expect(screen.queryByText(/session expired/)).toBeNull()
    await waitFor(() => expect(fakeAuth.session).toBeNull())
  })
})
