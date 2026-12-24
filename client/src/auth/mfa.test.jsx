// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for two-step sign-in (M4) — the code step at
//              sign-in and after a re-typed password, the gate on
//              guarded pages, forced admin setup and the Profile list.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import {
  authFailure,
  fakeAuth,
  makeFactor,
  makeSession,
  setFactors,
  setOwesCode,
  setSignedInBy,
} from "../test/fakeAuth.js"
import { PROFILE, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()

const CODE_LABEL = /6-digit code/

// An API error reply
const refusal = (status, code) =>
  HttpResponse.json({ error: { code, message: code } }, { status })

// Type a code into scope and press the button named
async function enterCode(scope, button = "Verify code") {
  await user.type(await scope.findByLabelText(CODE_LABEL), "123456")
  await user.click(scope.getByRole("button", { name: button }))
}

// Fill in the sign-in modal opened at url and send it
async function submitSignIn(url) {
  const { router, container } = renderRoute(url)
  const dialog = within(screen.getByRole("dialog", { name: "Sign in" }))
  await user.type(dialog.getByLabelText("Email"), "a@b.com")
  await user.type(dialog.getByLabelText(/^Password/), "long-enough-pw")
  await user.click(dialog.getByRole("button", { name: "Complete CAPTCHA" }))
  await user.click(dialog.getByRole("button", { name: "Sign in" }))
  return { router, dialog, container }
}

// Sign in through the modal as an account that owes a code
async function signInOwingCode() {
  setFactors([makeFactor()])
  passwordOwesCode()
  const result = await submitSignIn("/?auth=login&next=%2Fdisciplines")
  await result.dialog.findByLabelText(CODE_LABEL)
  return result
}

describe("signing in with two-step sign-in", () => {
  // The password alone stays on the modal; the code moves on
  it("asks for the code before leaving", async () => {
    servePlayerApi({ profile: PROFILE })
    const { router, dialog, container } = await signInOwingCode()
    expect(router.state.location.pathname).toBe("/")
    expect(dialog.getByLabelText(CODE_LABEL)).toHaveFocus()
    expect(await a11yViolations(container)).toEqual([])

    await enterCode(dialog)
    expect(fakeAuth.mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: "factor-1",
      code: "123456",
    })
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/disciplines"),
    )
    // Leaving this way is a finished sign-in, not an abandoned one
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  // A wrong code explains itself and clears the box
  it("rejects a wrong code", async () => {
    servePlayerApi({ profile: PROFILE })
    const { router, dialog } = await signInOwingCode()
    fakeAuth.mfa.challengeAndVerify.mockResolvedValue(
      authFailure("mfa_verification_failed"),
    )
    await enterCode(dialog)
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "That code didn't work.",
    )
    expect(dialog.getByLabelText(CODE_LABEL)).toHaveValue("")
    expect(router.state.location.pathname).toBe("/")
  })

  // Switching to Register would leave the sign-in half finished
  it("hides the tabs during the code step", async () => {
    servePlayerApi({ profile: PROFILE })
    const { dialog } = await signInOwingCode()
    expect(dialog.queryByRole("tab")).not.toBeInTheDocument()
  })

  // So would closing the modal, unless it signs out
  it("signs out when closed during the code step", async () => {
    servePlayerApi({ profile: PROFILE })
    const { dialog } = await signInOwingCode()
    await user.click(dialog.getByRole("button", { name: "Close" }))
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "local" })
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    )
  })

  // Back or an edited address closes the modal without its button
  it("signs out when the address leaves the code step", async () => {
    servePlayerApi({ profile: PROFILE })
    const { router } = await signInOwingCode()
    await act(() => router.navigate("/about"))
    await waitFor(() =>
      expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "local" }),
    )
    // The next sign-in starts at the password, not the code
    await act(() => router.navigate("/about?auth=login"))
    const dialog = within(screen.getByRole("dialog", { name: "Sign in" }))
    expect(dialog.getByLabelText("Email")).toBeInTheDocument()
  })

  // The way out signs the half-finished session off
  it("can start again with another account", async () => {
    servePlayerApi({ profile: PROFILE })
    const { dialog } = await signInOwingCode()
    await user.click(
      dialog.getByRole("button", { name: "Use a different account" }),
    )
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "local" })
    await dialog.findByLabelText("Email")
  })
})

describe("signing in from a public page", () => {
  // A password sign-in that owes no code
  const signInFromAbout = () => {
    fakeAuth.signInWithPassword.mockImplementation(async () => {
      fakeAuth.setSession(makeSession(), "SIGNED_IN")
      return { data: {}, error: null }
    })
    return submitSignIn("/about?auth=login&next=%2Fabout")
  }

  // Nothing on a public page would say that setup is owed
  it("sends staff who owe setup to the setup screen", async () => {
    servePlayerApi({ profile: PROFILE })
    server.use(
      http.get(apiUrl("/me"), () => refusal(403, "MFA_SETUP_REQUIRED")),
    )
    const { router } = await signInFromAbout()
    await screen.findByRole("heading", { name: "Set up two-step sign-in" })
    expect(router.state.location.pathname).toBe("/profile")
  })

  // Everyone else goes back where they were
  it("returns any other account to the page", async () => {
    servePlayerApi({ profile: PROFILE })
    const { router } = await signInFromAbout()
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    )
    expect(router.state.location.pathname).toBe("/about")
  })
})

describe("guarded pages", () => {
  // A reload part-way through signing in: code first, then the page
  it("holds the page until the code is given", async () => {
    setOwesCode(true)
    setFactors([makeFactor(), makeFactor("factor-2", "Authenticator 2")])
    servePlayerApi({ profile: PROFILE })
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("heading", { name: "Two-step sign-in" })
    expect(
      screen.queryByRole("heading", { name: /Pick your specialty/ }),
    ).not.toBeInTheDocument()

    await user.selectOptions(
      await screen.findByLabelText("Authenticator"),
      "factor-2",
    )
    await enterCode(screen)
    expect(fakeAuth.mfa.challengeAndVerify).toHaveBeenCalledWith({
      factorId: "factor-2",
      code: "123456",
    })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
  })

  // The stored session can be behind (enrolled on another device):
  // the API's refusal brings up the same step
  it("asks for a code when the API requires it", async () => {
    setFactors([makeFactor()])
    let verified = false
    fakeAuth.mfa.challengeAndVerify.mockImplementation(async () => {
      verified = true
      fakeAuth.setSession(makeSession(), "MFA_CHALLENGE_VERIFIED")
      return { data: {}, error: null }
    })
    servePlayerApi({ profile: PROFILE })
    server.use(
      http.get(apiUrl("/me"), () =>
        verified ? HttpResponse.json(PROFILE) : refusal(403, "MFA_REQUIRED"),
      ),
    )
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("heading", { name: "Two-step sign-in" })
    await enterCode(screen)
    await screen.findByRole("heading", { name: /Pick your specialty/ })
  })

  // An admin with no authenticator has to add one
  it("makes an admin set up an authenticator", async () => {
    let verified = false
    fakeAuth.mfa.challengeAndVerify.mockImplementation(async () => {
      verified = true
      fakeAuth.setSession(makeSession(), "MFA_CHALLENGE_VERIFIED")
      return { data: {}, error: null }
    })
    servePlayerApi({ profile: PROFILE })
    server.use(
      http.get(apiUrl("/me"), () =>
        verified
          ? HttpResponse.json(PROFILE)
          : refusal(403, "MFA_SETUP_REQUIRED"),
      ),
    )
    const { container } = renderRoute("/disciplines", signedIn)
    await screen.findByRole("heading", { name: "Set up two-step sign-in" })
    await screen.findByRole("img", { name: /QR code/ })
    expect(screen.getByTestId("totp-secret")).toHaveTextContent(
      "JBSW Y3DP EHPK 3PXP",
    )
    expect(await a11yViolations(container)).toEqual([])
    expect(screen.getByText(/see other people's data/)).toBeVisible()

    await enterCode(screen, "Turn on two-step sign-in")
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(fakeAuth.mfa.enroll).toHaveBeenCalledTimes(1)
  })
})

// Open the profile page and return its two-step section
async function openSection(profile = PROFILE) {
  servePlayerApi({ profile })
  const result = renderRoute("/profile", signedIn)
  const heading = await screen.findByRole("heading", {
    name: "Two-step sign-in",
  })
  return { ...result, section: within(heading.closest("section")) }
}

describe("Profile two-step sign-in", () => {
  // Adding: clear stale attempts, enrol, confirm with a code
  it("adds an authenticator", async () => {
    setFactors([{ ...makeFactor("stale"), status: "unverified" }])
    const { section, container } = await openSection()
    await user.click(
      await section.findByRole("button", { name: "Add an authenticator" }),
    )
    await section.findByRole("img", { name: /QR code/ })
    expect(fakeAuth.mfa.unenroll).toHaveBeenCalledWith({ factorId: "stale" })
    expect(fakeAuth.mfa.enroll).toHaveBeenCalledWith({
      factorType: "totp",
      issuer: "Diagnosis Unknown",
      friendlyName: "Authenticator",
    })
    expect(await a11yViolations(container)).toEqual([])

    setFactors([makeFactor("factor-new")])
    await enterCode(section, "Turn on two-step sign-in")
    await section.findByText(/Authenticator added/)
    await section.findByRole("button", { name: "Remove Authenticator" })
  })

  // Cancelling drops the unfinished enrolment
  it("cancels an unfinished setup", async () => {
    const { section } = await openSection()
    await user.click(
      await section.findByRole("button", { name: "Add an authenticator" }),
    )
    await section.findByRole("img", { name: /QR code/ })
    await user.click(section.getByRole("button", { name: "Cancel" }))
    await section.findByRole("button", { name: "Add an authenticator" })
    expect(fakeAuth.mfa.unenroll).toHaveBeenCalledWith({
      factorId: "factor-new",
    })
  })

  // Removing asks first, then refreshes the session
  it("removes an authenticator", async () => {
    setFactors([makeFactor()])
    const { section } = await openSection()
    await user.click(
      await section.findByRole("button", { name: "Remove Authenticator" }),
    )
    const dialog = within(
      screen.getByRole("dialog", { name: "Remove Authenticator?" }),
    )
    expect(fakeAuth.mfa.unenroll).not.toHaveBeenCalled()
    setFactors([])
    await user.click(dialog.getByRole("button", { name: "Remove" }))
    await section.findByText("Removed Authenticator.")
    expect(fakeAuth.mfa.unenroll).toHaveBeenCalledWith({
      factorId: "factor-1",
    })
    expect(fakeAuth.refreshSession).toHaveBeenCalled()
  })

  // The profile reports enrolment, so a change must refetch it
  it("refetches the profile after a removal", async () => {
    setFactors([makeFactor()])
    const { section } = await openSection()
    let reads = 0
    server.use(
      http.get(apiUrl("/me"), () => {
        reads += 1
        return HttpResponse.json(PROFILE)
      }),
    )
    await user.click(
      await section.findByRole("button", { name: "Remove Authenticator" }),
    )
    setFactors([])
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    )
    await waitFor(() => expect(reads).toBeGreaterThan(0))
  })

  // Staff cannot remove their only authenticator
  it.each(["admin", "org_admin"])("keeps the last for %s", async (role) => {
    setFactors([makeFactor()])
    const { section } = await openSection(profileAs(role))
    expect(
      await section.findByRole("button", { name: "Remove Authenticator" }),
    ).toBeDisabled()
    expect(section.getByText(/at least one authenticator/)).toBeVisible()
  })
})

describe("a re-typed password", () => {
  // Deleting with a stale sign-in: password, then code, then delete,
  // without the dialog being unmounted in between
  it("asks for the code before deleting", async () => {
    setFactors([makeFactor()])
    let deletes = 0
    server.use(
      http.delete(apiUrl("/me"), () => {
        deletes += 1
        return deletes === 1
          ? refusal(403, "REAUTH_REQUIRED")
          : new HttpResponse(null, { status: 204 })
      }),
    )
    fakeAuth.signInWithPassword.mockImplementation(async () => {
      setOwesCode(true)
      fakeAuth.setSession(makeSession(), "SIGNED_IN")
      return { data: {}, error: null }
    })
    servePlayerApi({ profile: PROFILE })
    renderRoute("/profile", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Delete account" }),
    )
    const dialog = within(
      screen.getByRole("dialog", { name: "Delete your account?" }),
    )
    await user.type(dialog.getByLabelText(/Type delete/), "delete")
    await user.click(dialog.getByRole("button", { name: "Delete my account" }))
    await user.type(await dialog.findByLabelText("Password"), "my-password")
    await user.click(dialog.getByRole("button", { name: "Complete CAPTCHA" }))
    await user.click(dialog.getByRole("button", { name: "Confirm and delete" }))
    await dialog.findByLabelText(CODE_LABEL)
    expect(deletes).toBe(1)
    await enterCode(dialog)
    await waitFor(() => expect(deletes).toBe(2))
  })
})

// A password sign-in leaves the new session owing a code
function passwordOwesCode() {
  fakeAuth.signInWithPassword.mockImplementation(async () => {
    setOwesCode(true)
    fakeAuth.setSession(makeSession(), "SIGNED_IN")
    return { data: {}, error: null }
  })
}

// Fill in the Change password form on Profile and send it
async function changePassword() {
  setFactors([makeFactor()])
  passwordOwesCode()
  servePlayerApi({ profile: PROFILE })
  renderRoute("/profile", signedIn)
  const heading = await screen.findByRole("heading", {
    name: "Change password",
  })
  const form = within(heading.closest("form"))
  await user.type(form.getByLabelText("Current password"), "old-password")
  await user.type(form.getByLabelText("New password"), "new-password")
  await user.type(form.getByLabelText("Confirm new password"), "new-password")
  await user.click(form.getByRole("button", { name: "Complete CAPTCHA" }))
  await user.click(form.getByRole("button", { name: "Update password" }))
  await screen.findByText(/finish changing your password/)
}

describe("code steps inside a page", () => {
  // The password only changes once the code is accepted
  it("changes the password after the code", async () => {
    await changePassword()
    expect(fakeAuth.updateUser).not.toHaveBeenCalled()
    await enterCode(screen)
    await screen.findByText(/Password changed/)
    expect(fakeAuth.updateUser).toHaveBeenCalledWith({
      password: "new-password",
      current_password: "old-password",
    })
  })

  // Leaving the step can't leave the page half signed in
  it("shows the full code screen after Cancel", async () => {
    await changePassword()
    await user.click(await screen.findByRole("button", { name: "Cancel" }))
    await screen.findByRole("heading", {
      name: "Two-step sign-in",
      level: 1,
    })
    expect(fakeAuth.updateUser).not.toHaveBeenCalled()
  })

  // Closing the dialog around it counts as leaving too
  it("shows the full code screen when a dialog is closed", async () => {
    setFactors([makeFactor()])
    passwordOwesCode()
    server.use(
      http.delete(apiUrl("/me"), () => refusal(403, "REAUTH_REQUIRED")),
    )
    servePlayerApi({ profile: PROFILE })
    renderRoute("/profile", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Delete account" }),
    )
    const dialog = within(
      screen.getByRole("dialog", { name: "Delete your account?" }),
    )
    await user.type(dialog.getByLabelText(/Type delete/), "delete")
    await user.click(dialog.getByRole("button", { name: "Delete my account" }))
    await user.type(await dialog.findByLabelText("Password"), "my-password")
    await user.click(dialog.getByRole("button", { name: "Complete CAPTCHA" }))
    await user.click(dialog.getByRole("button", { name: "Confirm and delete" }))
    await dialog.findByLabelText(CODE_LABEL)
    await user.click(dialog.getByRole("button", { name: "Close" }))
    await screen.findByRole("heading", {
      name: "Two-step sign-in",
      level: 1,
    })
  })

  // The emailed reset link alone can't change an enrolled password
  it("asks for the code before a password reset", async () => {
    setFactors([makeFactor()])
    setSignedInBy("recovery")
    setOwesCode(true)
    servePlayerApi({ profile: PROFILE })
    renderRoute("/reset-password", signedIn)
    await screen.findByLabelText(CODE_LABEL)
    expect(screen.queryByLabelText(/New password/)).not.toBeInTheDocument()
    await enterCode(screen)
    await screen.findByLabelText(/New password/)
  })

  // Removing the authenticator in use asks for another one's code
  it("asks again after removing the one in use", async () => {
    setFactors([makeFactor(), makeFactor("factor-2", "Authenticator 2")])
    const { section } = await openSection()
    fakeAuth.refreshSession.mockImplementation(async () => {
      setOwesCode(true)
      setFactors([makeFactor("factor-2", "Authenticator 2")])
      return { data: {}, error: null }
    })
    await user.click(
      await section.findByRole("button", { name: "Remove Authenticator" }),
    )
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Remove",
      }),
    )
    await section.findByText(/the authenticator you signed in with/)
    expect(
      section.queryByRole("button", { name: "Add an authenticator" }),
    ).not.toBeInTheDocument()
    await enterCode(section)
    await section.findByRole("button", { name: "Add an authenticator" })
  })

  // Removed on another device: refresh instead of a dead end
  it("moves on when no authenticator is left", async () => {
    setOwesCode(true)
    fakeAuth.refreshSession.mockImplementation(async () => {
      setOwesCode(false)
      return { data: {}, error: null }
    })
    servePlayerApi({ profile: PROFILE })
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    expect(fakeAuth.refreshSession).toHaveBeenCalledTimes(1)
  })
})
