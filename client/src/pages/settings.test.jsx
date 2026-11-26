// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the Settings page and display settings — the
//              ECG switch and font picker save to the account and show
//              on the page, a failed save is undone, and the cached
//              copy is read back safely.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { PROFILE, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { applySettings, readCachedSettings } from "../theme/uiSettings.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const html = document.documentElement

// Serve PATCH /me/settings, recording each body; returns the list
function serveSettingsSave(status = 200) {
  const bodies = []
  server.use(
    http.patch(apiUrl("/me/settings"), async ({ request }) => {
      const body = await request.json()
      bodies.push(body)
      if (status !== 200) {
        return HttpResponse.json(
          { error: { code: "INTERNAL", message: "Something went wrong" } },
          { status },
        )
      }
      return HttpResponse.json({ ...PROFILE, ...body })
    }),
  )
  return bodies
}

describe("Settings page", () => {
  // The account menu links to it
  it("is linked from the account menu", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Account menu" }),
    )
    const panel = screen.getByRole("group", { name: "Account" })
    expect(
      within(panel).getByRole("link", { name: "Settings" }),
    ).toHaveAttribute("href", "/settings")
  })

  // Shows the account's settings: ECG on, Classic font
  it("shows the saved settings", async () => {
    servePlayerApi()
    renderRoute("/settings", signedIn)
    const ecg = await screen.findByRole("switch", { name: "Moving ECG line" })
    expect(ecg).toBeChecked()
    expect(screen.getByRole("radio", { name: /Classic/ })).toBeChecked()
    expect(html).not.toHaveClass("no-ecg")
  })

  // Turning the ECG off saves it and hides the line straight away
  it("turns the ECG line off", async () => {
    servePlayerApi()
    const bodies = serveSettingsSave()
    renderRoute("/settings", signedIn)
    const ecg = await screen.findByRole("switch", { name: "Moving ECG line" })
    await user.click(ecg)
    expect(ecg).not.toBeChecked()
    await waitFor(() => expect(html).toHaveClass("no-ecg"))
    expect(bodies).toEqual([{ ecgEnabled: false }])
  })

  // Picking a font saves it and swaps the page's font class
  it("changes the font", async () => {
    servePlayerApi()
    const bodies = serveSettingsSave()
    renderRoute("/settings", signedIn)
    await user.click(await screen.findByRole("radio", { name: /Lexend/ }))
    await waitFor(() => expect(html).toHaveClass("font-lexend"))
    expect(screen.getByRole("radio", { name: /Lexend/ })).toBeChecked()
    expect(bodies).toEqual([{ font: "lexend" }])
    expect(readCachedSettings()).toEqual({ ecgEnabled: true, font: "lexend" })
  })

  // A failed save puts the switch back and says so
  it("undoes a failed save", async () => {
    servePlayerApi()
    serveSettingsSave(500)
    renderRoute("/settings", signedIn)
    const ecg = await screen.findByRole("switch", { name: "Moving ECG line" })
    await user.click(ecg)
    await screen.findByText(/Not saved/, undefined, { timeout: 5000 })
    expect(ecg).toBeChecked()
    expect(html).not.toHaveClass("no-ecg")
  })

  // The account's settings apply on any page once the profile loads
  it("applies the account's settings on sign-in", async () => {
    servePlayerApi({
      profile: { ...PROFILE, ecgEnabled: false, font: "modern" },
    })
    renderRoute("/disciplines", signedIn)
    await waitFor(() => expect(html).toHaveClass("font-modern"))
    expect(html).toHaveClass("no-ecg")
  })

  // The theme buttons flip this device's theme
  it("sets the theme", async () => {
    servePlayerApi()
    renderRoute("/settings", signedIn)
    const group = await screen.findByRole("group", { name: "Theme" })
    await user.click(within(group).getByRole("button", { name: "Light" }))
    expect(html).toHaveClass("light")
    expect(
      within(group).getByRole("button", { name: "Light" }),
    ).toHaveAttribute("aria-pressed", "true")
  })

  it("is accessible", async () => {
    servePlayerApi()
    const { container } = renderRoute("/settings", signedIn)
    await screen.findByRole("switch", { name: "Moving ECG line" })
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("cached display settings", () => {
  // Junk in storage falls back to the defaults
  it("ignores bad cached values", () => {
    localStorage.setItem("ui-settings", '{"ecgEnabled":"yes","font":"x"}')
    expect(readCachedSettings()).toEqual({ ecgEnabled: true, font: "classic" })
    localStorage.setItem("ui-settings", "not json")
    expect(readCachedSettings()).toEqual({ ecgEnabled: true, font: "classic" })
  })

  // Classic needs no class; others get exactly one
  it("puts one font class on the page", () => {
    applySettings({ ecgEnabled: true, font: "readable" })
    applySettings({ ecgEnabled: true, font: "modern" })
    expect(html).toHaveClass("font-modern")
    expect(html).not.toHaveClass("font-readable")
    applySettings({ ecgEnabled: true, font: "classic" })
    expect(html.className).not.toMatch(/font-/)
  })
})
