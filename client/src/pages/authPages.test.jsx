// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the email-link pages — verification callback
//              and choosing a new password.

import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it } from "vitest"
import { authFailure, fakeAuth, makeSession } from "../test/fakeAuth.js"
import { renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

beforeEach(() => {
  server.use(
    http.get(apiUrl("/me"), () =>
      HttpResponse.json({ id: "u1", role: "player" }),
    ),
  )
})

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
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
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
  })
})
