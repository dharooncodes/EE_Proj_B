// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the page frame — disclaimer on every page
//              (S22), 404 route and an axe accessibility check.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it, vi } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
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
    screen.getByRole("heading", { name: /Diagnosis Unknown/ })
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
