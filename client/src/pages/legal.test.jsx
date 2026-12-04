// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the placeholder legal pages (compliance C1):
//              each renders under the review banner, unknown names
//              404, and the footer links to them.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { LEGAL_PAGES, TERMS_VERSION } from "../content/legal.js"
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

  // Footer and "See also" both reach the accessibility statement
  it("links the accessibility statement from the footer", async () => {
    const { router } = renderRoute("/about")
    const footer = await screen.findByRole("contentinfo")
    await user.click(
      within(footer).getByRole("link", { name: "Accessibility" }),
    )
    await screen.findByRole("heading", {
      level: 1,
      name: /Accessibility statement/,
    })
    expect(router.state.location.pathname).toBe("/legal/accessibility")
  })

  // H13: the notice points to the self-service export, not only email
  it("points to Download my data for a copy", async () => {
    renderRoute("/legal/privacy")
    const article = await screen.findByRole("article")
    expect(article).toHaveTextContent(/"Download my data" on your Profile/)
  })

  it("lists the statement under See also", async () => {
    renderRoute("/legal/privacy")
    const article = await screen.findByRole("article")
    expect(
      within(article).getByRole("link", { name: "accessibility statement" }),
    ).toHaveAttribute("href", "/legal/accessibility")
  })

  // The statement must not claim testing that never happened
  it("says screen readers have not been tested", async () => {
    renderRoute("/legal/accessibility")
    const article = await screen.findByRole("article")
    expect(article).toHaveTextContent(/not been tested with a screen reader/)
    expect(article).not.toHaveTextContent(/fully compliant/i)
  })

  // Statement edits don't ask users to re-accept, so no version there
  it("shows no terms version on the statement", async () => {
    renderRoute("/legal/accessibility")
    const article = await screen.findByRole("article")
    expect(article).not.toHaveTextContent(TERMS_VERSION)
  })

  it("is accessible", async () => {
    const { container } = renderRoute("/legal/dpa")
    await screen.findByRole("note")
    expect(await a11yViolations(container)).toEqual([])
  })
})
