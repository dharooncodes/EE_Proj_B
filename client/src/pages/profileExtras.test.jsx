// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the profile extras — pronouns, the profile
//              picture (upload, show, remove, bad files) and changing
//              the password.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { Blob as NodeBlob } from "node:buffer"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AvatarError, shrinkToSquare } from "../lib/avatarImage.js"
import { authFailure, fakeAuth, makeSession } from "../test/fakeAuth.js"
import { PROFILE, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

// Canvas isn't available in jsdom, so the shrinking step is faked
vi.mock("../lib/avatarImage.js", async (importOriginal) => ({
  ...(await importOriginal()),
  shrinkToSquare: vi.fn(),
}))

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const PICTURE_TIME = "2026-11-26T12:00:00Z"

beforeEach(() => {
  // Node's Blob, not jsdom's: fetch can't read the bytes of a jsdom Blob
  shrinkToSquare.mockResolvedValue(
    new NodeBlob(["webp-bytes"], { type: "image/webp" }),
  )
})

describe("Pronouns", () => {
  // A preset is saved and then shown in the account menu
  it("saves a preset and shows it by the name", async () => {
    let sent
    servePlayerApi({ profile: { ...PROFILE, displayName: "Ada Lovelace" } })
    server.use(
      http.patch(apiUrl("/me/pronouns"), async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({
          ...PROFILE,
          displayName: "Ada Lovelace",
          pronouns: sent.pronouns,
        })
      }),
    )
    renderRoute("/profile", signedIn)
    await user.click(await screen.findByRole("radio", { name: "they/them" }))
    await user.click(screen.getByRole("button", { name: "Save pronouns" }))
    await waitFor(() => expect(sent).toEqual({ pronouns: "they/them" }))

    await user.click(screen.getByRole("button", { name: "Account menu" }))
    const panel = screen.getByRole("group", { name: "Account" })
    within(panel).getByText("they/them")
  })

  // Writing your own sends the typed text; Don't show sends null
  it("writes your own or shows none", async () => {
    const sent = []
    servePlayerApi()
    server.use(
      http.patch(apiUrl("/me/pronouns"), async ({ request }) => {
        const body = await request.json()
        sent.push(body)
        return HttpResponse.json({ ...PROFILE, ...body })
      }),
    )
    renderRoute("/profile", signedIn)
    await user.click(await screen.findByRole("radio", { name: "Write my own" }))
    await user.type(screen.getByLabelText("Your pronouns"), " xe/xem ")
    await user.click(screen.getByRole("button", { name: "Save pronouns" }))
    await user.click(screen.getByRole("radio", { name: "Don't show" }))
    await user.click(screen.getByRole("button", { name: "Save pronouns" }))
    await waitFor(() =>
      expect(sent).toEqual([{ pronouns: "xe/xem" }, { pronouns: null }]),
    )
  })
})

describe("Profile picture", () => {
  // Uploading sends the shrunk image and shows it straight away
  it("uploads and shows the picture", async () => {
    let uploaded
    servePlayerApi()
    server.use(
      http.put(apiUrl("/me/avatar"), async ({ request }) => {
        uploaded = {
          type: request.headers.get("content-type"),
          body: await request.text(),
        }
        return HttpResponse.json({ ...PROFILE, avatarUpdatedAt: PICTURE_TIME })
      }),
      http.get(
        apiUrl("/me/avatar"),
        () =>
          new HttpResponse(
            new NodeBlob(["webp-bytes"], { type: "image/webp" }),
            {
              headers: { "Content-Type": "image/webp" },
            },
          ),
      ),
    )
    const { container } = renderRoute("/profile", signedIn)
    const photo = new File(["raw"], "me.jpg", { type: "image/jpeg" })
    await user.upload(await screen.findByLabelText("Upload photo"), photo)

    await waitFor(() =>
      expect(uploaded).toEqual({ type: "image/webp", body: "webp-bytes" }),
    )
    expect(shrinkToSquare).toHaveBeenCalledWith(photo)
    await waitFor(() =>
      expect(container.querySelector("img[src^='data:']")).not.toBeNull(),
    )
    screen.getByRole("button", { name: "Use initials" })
  })

  // Another user signs in while the photo is still being shrunk
  it("never uploads the photo to the next user's account", async () => {
    const shrinking = Promise.withResolvers()
    shrinkToSquare.mockReturnValue(shrinking.promise)
    servePlayerApi()
    let uploaded = false
    server.use(
      http.put(apiUrl("/me/avatar"), () => {
        uploaded = true
        return HttpResponse.json(PROFILE)
      }),
    )
    renderRoute("/profile", signedIn)
    const photo = new File(["raw"], "me.png", { type: "image/png" })
    const input = await screen.findByLabelText("Upload photo")
    await user.upload(input, photo)
    act(() => fakeAuth.setSession(makeSession({ id: "someone-else" })))
    await waitFor(() => expect(input).not.toBeInTheDocument())
    await act(async () => {
      shrinking.resolve(new NodeBlob(["webp-bytes"], { type: "image/webp" }))
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(uploaded).toBe(false)
  })

  // Use initials removes it
  it("goes back to initials", async () => {
    let removed = false
    servePlayerApi({ profile: { ...PROFILE, avatarUpdatedAt: PICTURE_TIME } })
    server.use(
      http.get(apiUrl("/me/avatar"), () =>
        HttpResponse.text("x", { headers: { "Content-Type": "image/png" } }),
      ),
      http.delete(apiUrl("/me/avatar"), () => {
        removed = true
        return HttpResponse.json(PROFILE)
      }),
    )
    renderRoute("/profile", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Use initials" }),
    )
    await waitFor(() => expect(removed).toBe(true))
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Use initials" })).toBeNull(),
    )
  })

  // A file the browser can't use is explained, nothing is sent
  it("explains a bad file", async () => {
    shrinkToSquare.mockRejectedValue(
      new AvatarError("Choose a PNG, JPEG or WebP picture."),
    )
    servePlayerApi()
    renderRoute("/profile", signedIn)
    const gif = new File(["gif"], "a.gif", { type: "image/gif" })
    // As if picked with "All files" in the system dialog
    const anyFile = userEvent.setup({ applyAccept: false })
    await anyFile.upload(await screen.findByLabelText("Upload photo"), gif)
    await screen.findByText("Choose a PNG, JPEG or WebP picture.")
  })

  // The server's refusal (e.g. too large) is shown too
  it("shows a refused upload", async () => {
    servePlayerApi()
    server.use(
      http.put(apiUrl("/me/avatar"), () =>
        HttpResponse.json(
          {
            error: {
              code: "IMAGE_TOO_LARGE",
              message: "The picture is too large",
            },
          },
          { status: 413 },
        ),
      ),
    )
    renderRoute("/profile", signedIn)
    const photo = new File(["raw"], "me.png", { type: "image/png" })
    await user.upload(await screen.findByLabelText("Upload photo"), photo)
    await screen.findByText(/too large/)
  })
})

describe("Change password", () => {
  // Fill the three boxes and solve the CAPTCHA
  async function fill(current, next, confirm = next) {
    await user.type(await screen.findByLabelText("Current password"), current)
    await user.type(screen.getByLabelText("New password"), next)
    await user.type(screen.getByLabelText("Confirm new password"), confirm)
    await user.click(screen.getByRole("button", { name: "Complete CAPTCHA" }))
  }

  // Checks the old password, sets the new one, signs out elsewhere
  it("changes the password", async () => {
    servePlayerApi()
    // Signing out other devices keeps this one signed in
    fakeAuth.signOut.mockResolvedValueOnce({ error: null })
    renderRoute("/profile", signedIn)
    await fill("old-password", "a-new-passphrase")
    await user.click(screen.getByRole("button", { name: "Update password" }))

    await screen.findByText("Password changed. Other devices are signed out.")
    expect(fakeAuth.signInWithPassword).toHaveBeenCalledWith({
      email: PROFILE.email,
      password: "old-password",
      options: { captchaToken: "captcha-ok" },
    })
    expect(fakeAuth.updateUser).toHaveBeenCalledWith({
      password: "a-new-passphrase",
      current_password: "old-password",
    })
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "others" })
    expect(screen.getByLabelText("Current password")).toHaveValue("")
  })

  // Mismatched or short new passwords never reach Supabase
  it("checks the new password first", async () => {
    servePlayerApi()
    renderRoute("/profile", signedIn)
    await fill("old-password", "a-new-passphrase", "something-else")
    await user.click(screen.getByRole("button", { name: "Update password" }))
    await screen.findByText("The new passwords don't match.")
    expect(fakeAuth.signInWithPassword).not.toHaveBeenCalled()
  })

  // A wrong current password says so and changes nothing
  it("reports a wrong current password", async () => {
    servePlayerApi()
    fakeAuth.signInWithPassword.mockResolvedValue(
      authFailure("invalid_credentials"),
    )
    renderRoute("/profile", signedIn)
    await fill("wrong-password", "a-new-passphrase")
    await user.click(screen.getByRole("button", { name: "Update password" }))
    await screen.findByText("Your current password is wrong.")
    expect(fakeAuth.updateUser).not.toHaveBeenCalled()
  })

  // A failed sign-out elsewhere is reported and can be retried alone
  it("retries signing out other devices", async () => {
    servePlayerApi()
    fakeAuth.signOut.mockResolvedValueOnce(authFailure("unexpected_failure"))
    renderRoute("/profile", signedIn)
    await fill("old-password", "a-new-passphrase")
    await user.click(screen.getByRole("button", { name: "Update password" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /password was changed, but other devices could not be signed out/,
    )
    expect(screen.getByLabelText("Current password")).toHaveValue("")
    await user.click(
      screen.getByRole("button", { name: "Sign out other devices" }),
    )
    await screen.findByText("Password changed. Other devices are signed out.")
    expect(fakeAuth.updateUser).toHaveBeenCalledTimes(1)
    expect(fakeAuth.signOut).toHaveBeenCalledTimes(2)
    expect(
      screen.queryByRole("button", { name: "Sign out other devices" }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Password changed. Other devices are signed out."),
    ).toHaveFocus()
  })

  // A thrown sign-out still says the password changed; the retry button
  // stays through an unrelated failure
  it("keeps the retry after a thrown sign-out", async () => {
    servePlayerApi()
    fakeAuth.signOut.mockRejectedValueOnce(new Error("offline"))
    renderRoute("/profile", signedIn)
    await fill("old-password", "a-new-passphrase")
    await user.click(screen.getByRole("button", { name: "Update password" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /password was changed/,
    )

    fakeAuth.signInWithPassword.mockResolvedValue(
      authFailure("invalid_credentials"),
    )
    await fill("old-password", "another-passphrase")
    await user.click(screen.getByRole("button", { name: "Update password" }))
    await screen.findByText("Your current password is wrong.")
    screen.getByRole("button", { name: "Sign out other devices" })
  })
})

describe("Profile page", () => {
  it("is accessible", async () => {
    servePlayerApi()
    const { container } = renderRoute("/profile", signedIn)
    await screen.findByRole("heading", { name: "Change password" })
    expect(await a11yViolations(container)).toEqual([])
  })
})
