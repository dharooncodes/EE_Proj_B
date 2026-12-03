// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the page frame — disclaimer on every page
//              (S22), 404 route, the account menu and axe checks.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it, vi } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { PROFILE, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

describe("AppShell", () => {
  // The footer link opens the full disclaimer, and it closes again
  it("shows the disclaimer from any page", async () => {
    renderRoute("/no-such-page")
    await userEvent.click(screen.getByRole("button", { name: "Disclaimer" }))

    const dialog = screen.getByRole("dialog", { name: "Disclaimer" })
    within(dialog).getByText(/Nothing here is medical advice/)

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }))
    expect(dialog).not.toHaveAttribute("open")
  })

  // Unknown paths get the not-found page inside the shell
  it("renders 404 for unknown paths", () => {
    renderRoute("/nowhere")
    screen.getByRole("heading", { name: "Not found" })
    screen.getByRole("link", { name: "About Us" })
  })

  // No axe violations in either theme
  it.each(["dark", "light"])("is accessible in %s mode", async (theme) => {
    localStorage.setItem("theme", theme)
    const { container } = renderRoute("/")
    screen.getByRole("heading", { name: /Ten moves/ })
    expect(await a11yViolations(container)).toEqual([])
  })

  // A page that throws shows the crash page, not a blank screen
  it("catches render errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    server.use(
      http.get(apiUrl("/me"), () => HttpResponse.json({ id: "u1" })),
      // A malformed body makes the grid throw while rendering
      http.get(apiUrl("/disciplines"), () => HttpResponse.json({})),
      http.get(apiUrl("/me/stats"), () => HttpResponse.json({})),
      http.get(apiUrl("/sessions"), () => HttpResponse.json([])),
    )
    renderRoute("/disciplines", { session: makeSession() })
    await screen.findByRole("heading", { name: "Something went wrong" })
  })

  // Signing in from the header comes back to the same page
  it("signs in from the header back to this page", async () => {
    renderRoute("/about")
    const link = await screen.findByRole("link", {
      name: "Register / Sign In",
    })
    expect(link).toHaveAttribute("href", "/about?auth=login&next=%2Fabout")
  })
})

describe("Account menu", () => {
  const signedIn = { session: makeSession() }

  // Open the menu from the avatar button and return [button, panel]
  async function openMenu() {
    const button = await screen.findByRole("button", { name: "Account menu" })
    await userEvent.click(button)
    return [button, screen.getByRole("group", { name: "Account" })]
  }

  // Shows the player's initial; items are hidden until it opens
  it("starts closed with the player's initial", async () => {
    servePlayerApi({ profile: { ...PROFILE, displayName: "Ali Chaudhry" } })
    renderRoute("/disciplines", signedIn)
    const button = await screen.findByRole("button", { name: "Account menu" })
    await within(button).findByText("AC")
    expect(button).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("link", { name: "Profile" })).toBeNull()
  })

  // Opening shows the name, score, Profile and Sign Out; never the
  // email, and the theme switch lives in the header instead
  it("opens with name, score, profile and sign out", async () => {
    servePlayerApi({ profile: { ...PROFILE, displayName: "Ali Chaudhry" } })
    renderRoute("/disciplines", signedIn)
    const [button, panel] = await openMenu()
    expect(button).toHaveAttribute("aria-expanded", "true")
    within(panel).getByText("Ali Chaudhry")
    await within(panel).findByText("1080 pts")
    expect(panel).not.toHaveTextContent(PROFILE.email)
    within(panel).getByRole("link", { name: "Profile" })
    within(panel).getByRole("button", { name: "Sign Out" })
    expect(within(panel).queryByRole("button", { name: /mode$/ })).toBeNull()

    await userEvent.click(
      screen.getByRole("button", { name: "Switch to light mode" }),
    )
    expect(document.documentElement).toHaveClass("light")
  })

  // Escape closes it and puts focus back on the button
  it("closes on Escape", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const [button, panel] = await openMenu()
    await userEvent.keyboard("{Escape}")
    expect(panel).not.toBeVisible()
    expect(button).toHaveFocus()
  })

  // Tabbing past the last item closes it, so it never covers the page
  it("closes when focus leaves it", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const [button, panel] = await openMenu()
    within(panel).getByRole("button", { name: "Sign Out" }).focus()
    await userEvent.tab()
    expect(panel).not.toBeVisible()
    expect(button).toHaveAttribute("aria-expanded", "false")
  })

  // A click elsewhere on the page closes it
  it("closes on an outside click", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const [, panel] = await openMenu()
    await userEvent.click(screen.getByRole("contentinfo"))
    expect(panel).not.toBeVisible()
  })

  // Following a link inside it closes it on the new page
  it("closes after navigating", async () => {
    servePlayerApi()
    const { router } = renderRoute("/disciplines", signedIn)
    const [button, panel] = await openMenu()
    await userEvent.click(within(panel).getByRole("link", { name: "Profile" }))
    expect(router.state.location.pathname).toBe("/profile")
    expect(button).toHaveAttribute("aria-expanded", "false")
  })

  // No axe violations with the menu open, in either theme
  it.each(["dark", "light"])("is accessible open in %s", async (theme) => {
    localStorage.setItem("theme", theme)
    servePlayerApi()
    const { container } = renderRoute("/disciplines", signedIn)
    await openMenu()
    expect(await a11yViolations(container)).toEqual([])
  })
})
