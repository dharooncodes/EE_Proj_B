// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the discipline grid, case list, history and
//              About pages.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { CASE, servePlayerApi, summary } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }

describe("Disciplines", () => {
  // Cards with cases link on; empty ones say so and are not links
  it("shows the grid with counts", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const link = await screen.findByRole("link", {
      name: /Internal Medicine 1 case$/,
    })
    expect(link).toHaveAttribute("href", "/disciplines/internal-medicine")
    screen.getByRole("link", { name: /Geriatrics 2 cases/ })
    expect(screen.getByText("Coming soon").closest("a")).toBeNull()
  })

  // The stats strip sits beside the title
  it("shows the player's stats", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const stats = await screen.findByLabelText("Your progress")
    expect(stats).toHaveTextContent("1080")
    expect(stats).toHaveTextContent("Streak2")
  })

  // A failed load offers a retry
  it("reports a load failure", async () => {
    servePlayerApi()
    server.use(
      http.get(apiUrl("/disciplines"), () =>
        HttpResponse.json(
          { error: { code: "INTERNAL", message: "x" } },
          { status: 500 },
        ),
      ),
    )
    renderRoute("/disciplines", signedIn)
    expect(
      await screen.findByText("Could not load the disciplines.", undefined, {
        timeout: 5000,
      }),
    ).toBeInTheDocument()
  })

  it("is accessible", async () => {
    servePlayerApi()
    const { container } = renderRoute("/disciplines", signedIn)
    await screen.findByRole("link", { name: /Internal Medicine/ })
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Continue card", () => {
  // An unfinished attempt gets a Resume link straight back into play
  it("resumes the newest unfinished case", async () => {
    servePlayerApi({
      sessions: [
        summary({ id: "s9", status: "completed", isCorrect: true }),
        summary({ id: "s2", movesRemaining: 7, pointsRemaining: 700 }),
      ],
    })
    renderRoute("/disciplines", signedIn)
    const resume = await screen.findByRole("link", { name: "Resume case" })
    expect(resume).toHaveAttribute("href", "/play/s2")
    screen.getByText("7 moves left · 700 pts")
  })

  // Nothing unfinished, no card
  it("is absent with nothing in progress", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("link", { name: /Internal Medicine/ })
    expect(screen.queryByRole("link", { name: "Resume case" })).toBeNull()
  })
})

describe("Landing", () => {
  // Signed out, Start a case asks to sign in and then lands on cases
  it("sends visitors to sign in first", () => {
    renderRoute("/")
    expect(screen.getByRole("link", { name: "Start a case" })).toHaveAttribute(
      "href",
      "/?auth=login&next=%2Fdisciplines",
    )
  })

  // Signed in, it goes straight to the cases
  it("sends players to the cases", async () => {
    servePlayerApi()
    renderRoute("/", signedIn)
    // The session is read asynchronously, so wait for the link to update
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Start a case" }),
      ).toHaveAttribute("href", "/disciplines"),
    )
  })
})

describe("CaseList", () => {
  // The card for a case never played: New, Start case
  it("lists the discipline's cases", async () => {
    servePlayerApi()
    renderRoute("/disciplines/internal-medicine", signedIn)
    await screen.findByRole("heading", { name: "Internal Medicine" })
    const card = (await screen.findByText(CASE.title)).closest("li")
    within(card).getByText("New")
    within(card).getByText("medium")
    within(card).getByRole("button", { name: `Start case: ${CASE.title}` })
  })

  // Starting posts the case id and opens the new attempt
  it("starts a case", async () => {
    servePlayerApi()
    let posted
    server.use(
      http.post(apiUrl("/sessions"), async ({ request }) => {
        posted = await request.json()
        return HttpResponse.json({ id: "s9", caseId: "c1" }, { status: 201 })
      }),
    )
    const { router } = renderRoute("/disciplines/internal-medicine", signedIn)
    await userEvent.click(
      await screen.findByRole("button", { name: /Start case/ }),
    )
    expect(posted).toEqual({ caseId: "c1" })
    await waitFor(() => expect(router.state.location.pathname).toBe("/play/s9"))
  })

  // A solved case opens its attempt for review, no API write
  it("reviews a solved case", async () => {
    servePlayerApi({
      sessions: [
        summary({ id: "s1", status: "submitted", isCorrect: false, score: 0 }),
        summary({
          id: "s3",
          attempt: 2,
          status: "submitted",
          isCorrect: true,
          score: 750,
        }),
      ],
    })
    const { router } = renderRoute("/disciplines/internal-medicine", signedIn)
    const row = (await screen.findByText("Solved")).closest("li")
    // Rich row: attempts so far and best score
    expect(row).toHaveTextContent("Attempts2")
    expect(row).toHaveTextContent("Best750 pts")
    await userEvent.click(screen.getByRole("button", { name: /Review/ }))
    expect(router.state.location.pathname).toBe("/play/s3")
  })

  // Org-only cases are marked
  it("badges org cases", async () => {
    servePlayerApi({ cases: [{ ...CASE, visibility: "org" }] })
    renderRoute("/disciplines/internal-medicine", signedIn)
    await screen.findByText("Org")
  })

  // An unknown discipline is just empty (the API returns [])
  it("handles an empty discipline", async () => {
    servePlayerApi({ cases: [] })
    renderRoute("/disciplines/nothing-here", signedIn)
    await screen.findByText("No cases here yet.")
  })

  // Search narrows the list by title or summary, and says when nothing
  // matches
  it("filters cases by search", async () => {
    const second = { ...CASE, id: "c2", title: "A Fall at Home" }
    servePlayerApi({ cases: [CASE, second] })
    renderRoute("/disciplines/internal-medicine", signedIn)
    const search = await screen.findByRole("searchbox", {
      name: "Search cases",
    })
    await userEvent.type(search, "fall")
    screen.getByText("A Fall at Home")
    expect(screen.queryByText(CASE.title)).toBeNull()

    await userEvent.clear(search)
    await userEvent.type(search, "zebra")
    screen.getByText("No cases match “zebra”.")
  })

  it("is accessible", async () => {
    servePlayerApi()
    const { container } = renderRoute(
      "/disciplines/internal-medicine",
      signedIn,
    )
    await screen.findByText(CASE.title)
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("History", () => {
  // Attempts with result and score, linking to each
  it("lists attempts", async () => {
    servePlayerApi({
      sessions: [
        summary({
          id: "s2",
          attempt: 2,
          status: "submitted",
          isCorrect: true,
          score: 1080,
        }),
        summary({ id: "s1", status: "submitted", isCorrect: false, score: 0 }),
      ],
    })
    renderRoute("/history", signedIn)
    const rows = await screen.findAllByRole("row")
    expect(rows).toHaveLength(3) // header + 2
    within(rows[1]).getByText("Correct")
    within(rows[1]).getByText("1080")
    within(rows[2]).getByText("Incorrect")
    expect(
      within(rows[1]).getByRole("link", { name: CASE.title }),
    ).toHaveAttribute("href", "/play/s2")
  })

  // Nothing yet: point at the cases
  it("explains an empty history", async () => {
    servePlayerApi()
    renderRoute("/history", signedIn)
    await screen.findByText(/No attempts yet/)
  })

  // Signed-in nav shows Cases and History, marking the current page
  it("highlights its nav link", async () => {
    servePlayerApi()
    renderRoute("/history", signedIn)
    const nav = await screen.findByRole("navigation", { name: "Main" })
    expect(within(nav).getByRole("link", { name: "History" })).toHaveAttribute(
      "aria-current",
      "page",
    )
  })
})

describe("About", () => {
  // Public page with the team
  it("shows the team without signing in", async () => {
    const { container } = renderRoute("/about")
    screen.getByRole("heading", { name: /The Team/ })
    expect(screen.getAllByRole("listitem")).toHaveLength(6)
    expect(await a11yViolations(container)).toEqual([])
  })
})
