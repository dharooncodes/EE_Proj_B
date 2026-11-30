// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for tab titles, focus on route changes, the
//              footer animation button and the sign-in tabs' keys
//              (compliance M3).

import { act, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { servePlayerApi } from "../test/fixtures.js"
import { renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const html = document.documentElement
const SITE = "Diagnosis Unknown"
const signedIn = { session: makeSession() }

describe("tab titles", () => {
  // Each page names the tab; data-driven pages use their own name
  it.each([
    ["/", "Home"],
    ["/about", "About us"],
    ["/nowhere", "Page not found"],
    ["/legal/privacy", "Privacy notice"],
    ["/legal/accessibility", "Accessibility statement"],
  ])("names %s", async (path, name) => {
    renderRoute(path)
    await waitFor(() => expect(document.title).toBe(`${name} · ${SITE}`))
  })

  // A discipline's page takes the discipline's name once it loads
  it("uses the discipline's name", async () => {
    servePlayerApi()
    renderRoute("/disciplines/internal-medicine", signedIn)
    await waitFor(() =>
      expect(document.title).toBe(`Internal Medicine · ${SITE}`),
    )
  })

  // The title follows the page as the player moves around
  it("changes with the page", async () => {
    const { router } = renderRoute("/")
    await act(() => router.navigate("/about"))
    expect(document.title).toBe(`About us · ${SITE}`)
  })
})

describe("route focus", () => {
  // A first load leaves focus where the browser puts it
  it("leaves focus alone on the first load", () => {
    renderRoute("/about")
    expect(document.body).toHaveFocus()
  })

  // A new page takes focus to its heading, so it gets announced
  it("focuses the new page's heading", async () => {
    renderRoute("/")
    await userEvent.click(screen.getByRole("link", { name: "About Us" }))
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus(),
    )
  })

  // A page still loading has no heading, so the content area takes it
  it("falls back to the main area", async () => {
    server.use(
      http.get(apiUrl("/me"), () => new Promise(() => {})),
      http.get(apiUrl("/me/stats"), () => HttpResponse.json({})),
    )
    const { router } = renderRoute("/about", signedIn)
    await act(() => router.navigate("/history"))
    await waitFor(() => expect(screen.getByRole("main")).toHaveFocus())
  })

  // Opening the sign-in dialog is not a new page
  it("ignores the sign-in dialog", async () => {
    renderRoute("/about")
    const link = await screen.findByRole("link", {
      name: "Register / Sign In",
    })
    await userEvent.click(link)
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus()
  })
})

describe("footer animation button", () => {
  // Signed out, it stops the line on this device
  it("pauses and restarts the line when signed out", async () => {
    renderRoute("/about")
    await userEvent.click(
      screen.getByRole("button", { name: "Pause animation" }),
    )
    expect(html).toHaveClass("no-ecg")
    await userEvent.click(
      screen.getByRole("button", { name: "Play animation" }),
    )
    expect(html).not.toHaveClass("no-ecg")
  })

  // A visitor has no profile; asking for one would use up the API's
  // rate limit with 401s
  it("never asks for a profile when signed out", async () => {
    let asked = 0
    server.use(
      http.get(apiUrl("/me"), () => {
        asked += 1
        return new HttpResponse(null, { status: 401 })
      }),
    )
    renderRoute("/about")
    await screen.findByRole("link", { name: "Register / Sign In" })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(asked).toBe(0)
  })

  // Signed in, it saves to the account like the Settings switch
  it("saves to the account when signed in", async () => {
    servePlayerApi()
    const bodies = []
    server.use(
      http.patch(apiUrl("/me/settings"), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ ecgEnabled: false, font: "classic" })
      }),
    )
    renderRoute("/disciplines", signedIn)
    // The profile has loaded once the account menu shows
    await screen.findByRole("button", { name: "Account menu" })
    await screen.findByRole("heading", { name: /Pick your specialty/ })
    await userEvent.click(
      screen.getByRole("button", { name: "Pause animation" }),
    )
    await waitFor(() => expect(bodies).toEqual([{ ecgEnabled: false }]))
    await waitFor(() => expect(html).toHaveClass("no-ecg"))
  })
})

describe("sign-in tabs", () => {
  // A sign-in tab by its name
  const tab = (name) => screen.getByRole("tab", { name })

  // Only the selected tab is in the Tab order; the panel is named by it
  it("has one tab stop", () => {
    renderRoute("/?auth=login")
    expect(tab("Sign in")).toHaveAttribute("tabindex", "0")
    expect(tab("Register")).toHaveAttribute("tabindex", "-1")
    screen.getByRole("tabpanel", { name: "Sign in" })
  })

  // Arrows wrap around; Home and End jump to the ends
  it.each([
    ["{ArrowRight}", "Register"],
    ["{ArrowLeft}", "Register"],
    ["{End}", "Register"],
    ["{ArrowRight}{ArrowRight}", "Sign in"],
    ["{End}{Home}", "Sign in"],
  ])("moves with %s", async (keys, name) => {
    renderRoute("/?auth=login")
    tab("Sign in").focus()
    await userEvent.keyboard(keys)
    await waitFor(() =>
      expect(tab(name)).toHaveAttribute("aria-selected", "true"),
    )
    expect(tab(name)).toHaveFocus()
  })
})
