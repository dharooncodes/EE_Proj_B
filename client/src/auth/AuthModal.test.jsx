// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the sign-in / register / reset modal — the
//              CAPTCHA and terms gates (S4, S22) and the auth calls.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { beforeEach, describe, expect, it } from "vitest"
import { authFailure, fakeAuth } from "../test/fakeAuth.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { safeNext } from "./auth.js"
import { TERMS_VERSION } from "../content/legal.js"

const user = userEvent.setup()

// The open modal, by its title
const modal = (title) => screen.getByRole("dialog", { name: title })

// Fill in email and password inside the modal
async function fillCredentials(dialog) {
  await user.type(within(dialog).getByLabelText("Email"), "a@b.com")
  await user.type(within(dialog).getByLabelText(/^Password/), "long-enough-pw")
}

// Signed-in pages need a profile; give them one
beforeEach(() => {
  server.use(
    http.get(apiUrl("/me"), () =>
      HttpResponse.json({ id: "u1", role: "player" }),
    ),
  )
})

describe("register", () => {
  // Submit stays disabled until the CAPTCHA, terms and age are done
  it("needs CAPTCHA, terms and age", async () => {
    renderRoute("/?auth=register")
    const dialog = modal("Register")
    const submit = within(dialog).getByRole("button", {
      name: "Create account",
    })
    await fillCredentials(dialog)
    expect(submit).toBeDisabled()

    await user.click(
      within(dialog).getByRole("checkbox", { name: /accept the disclaimer/ }),
    )
    expect(submit).toBeDisabled()
    await user.click(
      within(dialog).getByRole("checkbox", { name: "I am 16 or over." }),
    )
    expect(submit).toBeDisabled()

    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    expect(submit).toBeEnabled()
  })

  // Sign-up sends the token, the callback URL and the acceptance flag
  it("signs up and asks to verify the email", async () => {
    renderRoute("/?auth=register")
    const dialog = modal("Register")
    await fillCredentials(dialog)
    await user.click(
      within(dialog).getByRole("checkbox", { name: /accept the disclaimer/ }),
    )
    await user.click(
      within(dialog).getByRole("checkbox", { name: "I am 16 or over." }),
    )
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    const region = within(dialog).getByRole("status")
    await user.click(
      within(dialog).getByRole("button", { name: "Create account" }),
    )

    expect(fakeAuth.signUp).toHaveBeenCalledWith({
      email: "a@b.com",
      password: "long-enough-pw",
      options: {
        captchaToken: "captcha-ok",
        emailRedirectTo: `${location.origin}/auth/callback`,
        data: {
          accepted_terms: true,
          terms_version: TERMS_VERSION,
          age_confirmed: 16,
        },
      },
    })
    expect(await within(dialog).findByText(/Check your email/)).toBe(region)
  })
})

describe("sign in", () => {
  // Success leaves for the page the player was sent away from
  it("signs in and goes to ?next=", async () => {
    fakeAuth.signInWithPassword.mockImplementation(async () => {
      fakeAuth.setSession(
        { access_token: "t", user: { user_metadata: {} } },
        "SIGNED_IN",
      )
      return { data: {}, error: null }
    })
    const { router } = renderRoute("/?auth=login&next=%2Fdisciplines")
    const dialog = modal("Sign in")
    await fillCredentials(dialog)
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    await user.click(within(dialog).getByRole("button", { name: "Sign in" }))

    expect(fakeAuth.signInWithPassword).toHaveBeenCalledWith({
      email: "a@b.com",
      password: "long-enough-pw",
      options: { captchaToken: "captcha-ok" },
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
  })

  // A failure shows a friendly message and needs a fresh CAPTCHA
  it("shows the error and resets the CAPTCHA", async () => {
    fakeAuth.signInWithPassword.mockResolvedValue(
      authFailure("invalid_credentials"),
    )
    renderRoute("/?auth=login")
    const dialog = modal("Sign in")
    await fillCredentials(dialog)
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    const submit = within(dialog).getByRole("button", { name: "Sign in" })
    await user.click(submit)

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Wrong email or password.",
    )
    expect(submit).toBeDisabled()
  })

  // Only paths on this site are followed after signing in
  it.each([
    ["/cases", "/cases"],
    ["//evil.example", "/disciplines"],
    ["/\\evil.example", "/disciplines"],
    ["https://evil.example", "/disciplines"],
    [null, "/disciplines"],
  ])("safeNext(%s) is %s", (next, expected) => {
    expect(safeNext(next)).toBe(expected)
  })
})

describe("forgot password", () => {
  // Sends the reset email with a CAPTCHA token and the reset URL
  it("requests a reset link", async () => {
    renderRoute("/?auth=login")
    await user.click(
      within(modal("Sign in")).getByRole("button", {
        name: "Forgot password?",
      }),
    )
    const dialog = modal("Reset password")
    await user.type(within(dialog).getByLabelText("Email"), "a@b.com")
    await user.click(
      within(dialog).getByRole("button", { name: "Complete CAPTCHA" }),
    )
    const region = within(dialog).getByRole("status")
    await user.click(
      within(dialog).getByRole("button", { name: "Send reset link" }),
    )

    expect(fakeAuth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.com", {
      captchaToken: "captcha-ok",
      redirectTo: `${location.origin}/reset-password`,
    })
    expect(await within(dialog).findByText(/reset link is on its way/)).toBe(
      region,
    )
  })
})

describe("modal", () => {
  // Opened from the header, switchable by tab, closable
  it("opens, switches tabs and closes", async () => {
    const { router } = renderRoute("/")
    await user.click(
      await screen.findByRole("link", { name: "Register / Sign In" }),
    )
    await user.click(
      within(modal("Sign in")).getByRole("tab", { name: "Register" }),
    )
    within(modal("Register")).getByRole("checkbox", {
      name: "I am 16 or over.",
    })

    await user.click(
      within(modal("Register")).getByRole("button", { name: "Close" }),
    )
    expect(router.state.location.search).toBe("")
  })

  // No axe violations in either form
  it.each(["login", "register"])("%s form is accessible", async (view) => {
    const { container } = renderRoute(`/?auth=${view}`)
    await screen.findByRole("dialog")
    expect(await a11yViolations(container)).toEqual([])
  })
})
