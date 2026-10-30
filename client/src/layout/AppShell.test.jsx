// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the page frame — disclaimer on every page
//              (S22), 404 route and an axe accessibility check.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { a11yViolations, renderRoute } from "../test/render.jsx"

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
})
