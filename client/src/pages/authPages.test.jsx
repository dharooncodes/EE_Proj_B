// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the email-link pages — verification callback
//              and choosing a new password.

import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"
import {
  authFailure,
  fakeAuth,
  makeSession,
  setSignedInBy,
} from "../test/fakeAuth.js"
import { servePlayerApi } from "../test/fixtures.js"
import { renderRoute } from "../test/render.jsx"

// Both pages lead on to the discipline grid, which loads its data
beforeEach(() => servePlayerApi())

describe("AuthCallback", () => {
  // The link signed the player in: on to the discipline grid
  it("continues when signed in", async () => {
    const { router } = renderRoute("/auth/callback", {
      session: makeSession(),
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
  })

  // Opened elsewhere: verified, but needs a normal sign-in
  it("asks to sign in without a session", async () => {
    renderRoute("/auth/callback")
    await screen.findByRole("heading", { name: "Email verified" })
    screen.getByRole("link", { name: "Sign in" })
  })

  // An error in the link is reported as expired
  it("reports a bad link", async () => {
    renderRoute("/auth/callback?error=access_denied")
    await screen.findByRole("heading", { name: "Link expired" })
  })
})

describe("ResetPassword", () => {
  beforeEach(() => setSignedInBy("recovery"))

  // A normal sign-in, or a link opened long ago, gets no form
  it.each([
    ["password", 0],
    ["recovery", 61],
  ])("offers no form after %s, %i minutes ago", async (method, minutes) => {
    setSignedInBy(method, minutes)
    renderRoute("/reset-password", { session: makeSession() })
    await screen.findByRole("heading", { name: "Open your reset link" })
    screen.getByRole("link", { name: "Go to your profile" })
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
  })

  // The session can be replaced by another tab: Supabase then refuses
  it("explains a refusal for want of the old password", async () => {
    fakeAuth.updateUser.mockResolvedValue(
      authFailure("current_password_required"),
    )
    renderRoute("/reset-password", { session: makeSession() })
    await userEvent.type(
      await screen.findByLabelText(/New password/),
      "brand-new-pw",
    )
    await userEvent.click(screen.getByRole("button", { name: "Save password" }))
    await screen.findByRole("heading", { name: "Open your reset link" })
  })

  // Without the link's session there is nothing to reset
  it("explains a dead link", async () => {
    renderRoute("/reset-password")
    await screen.findByRole("link", { name: "Send a new link" })
  })

  // Saves the password, then goes to the game
  it("saves the new password", async () => {
    const { router } = renderRoute("/reset-password", {
      session: makeSession(),
    })
    await userEvent.type(
      await screen.findByLabelText(/New password/),
      "brand-new-pw",
    )
    await userEvent.click(screen.getByRole("button", { name: "Save password" }))
    expect(fakeAuth.updateUser).toHaveBeenCalledWith({
      password: "brand-new-pw",
    })
    // Anyone else holding the old password is signed out (H17)
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "others" })
    const [updated] = fakeAuth.updateUser.mock.invocationCallOrder
    const [signedOut] = fakeAuth.signOut.mock.invocationCallOrder
    expect(updated).toBeLessThan(signedOut)
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
  })

  // A thrown error is shown and the form works again (H17)
  it("recovers from a thrown error", async () => {
    fakeAuth.updateUser.mockRejectedValue(new Error("offline"))
    renderRoute("/reset-password", { session: makeSession() })
    await userEvent.type(
      await screen.findByLabelText(/New password/),
      "brand-new-pw",
    )
    await userEvent.click(screen.getByRole("button", { name: "Save password" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    )
    expect(screen.getByRole("button", { name: "Save password" })).toBeEnabled()
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // Supabase's refusal is shown in plain words
  it("shows a failure", async () => {
    fakeAuth.updateUser.mockResolvedValue(authFailure("same_password"))
    renderRoute("/reset-password", { session: makeSession() })
    await userEvent.type(
      await screen.findByLabelText(/New password/),
      "same-old-pw",
    )
    await userEvent.click(screen.getByRole("button", { name: "Save password" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your new password must differ from the old one.",
    )
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // A failed sign-out elsewhere is reported; retrying only signs out
  it("retries signing out other devices", async () => {
    fakeAuth.signOut.mockResolvedValueOnce(authFailure("unexpected_failure"))
    const { router } = renderRoute("/reset-password", {
      session: makeSession(),
    })
    await userEvent.type(
      await screen.findByLabelText(/New password/),
      "brand-new-pw",
    )
    await userEvent.click(screen.getByRole("button", { name: "Save password" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /password was changed, but other devices could not be signed out/,
    )
    expect(router.state.location.pathname).toBe("/reset-password")
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    screen.getByRole("link", { name: "Continue anyway" })
    await userEvent.click(
      screen.getByRole("button", { name: "Sign out other devices" }),
    )
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
    expect(fakeAuth.updateUser).toHaveBeenCalledTimes(1)
    expect(fakeAuth.signOut).toHaveBeenCalledTimes(2)
  })
})
