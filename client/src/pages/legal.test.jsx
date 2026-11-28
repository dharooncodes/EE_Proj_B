// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the placeholder legal pages (compliance C1):
//              each renders under the review banner, unknown names
//              404, and the footer links to them.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { LEGAL_PAGES } from "../content/legal.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"

const user = userEvent.setup()

describe("legal pages", () => {
  // Every page has its title and the "needs legal review" banner
  it.each(Object.keys(LEGAL_PAGES))("shows %s as a draft", async (doc) => {
    renderRoute(`/legal/${doc}`)
    await screen.findByRole("heading", {
      level: 1,
      name: new RegExp(LEGAL_PAGES[doc].title),
    })
    expect(screen.getByRole("note")).toHaveTextContent(/Needs legal review/)
  })

  // A name that is not a legal page gets the normal 404
  it.each(["nope", "toString"])("404s for %s", async (doc) => {
    renderRoute(`/legal/${doc}`)
    await screen.findByRole("heading", { name: "Not found" })
  })

  // The footer reaches the privacy notice from any page
  it("is linked from the footer", async () => {
    const { router } = renderRoute("/about")
    const footer = await screen.findByRole("contentinfo")
    await user.click(within(footer).getByRole("link", { name: "Privacy" }))
    await screen.findByRole("heading", { level: 1, name: /Privacy notice/ })
    expect(router.state.location.pathname).toBe("/legal/privacy")
  })

  it("is accessible", async () => {
    const { container } = renderRoute("/legal/dpa")
    await screen.findByRole("note")
    expect(await a11yViolations(container)).toEqual([])
  })
})
