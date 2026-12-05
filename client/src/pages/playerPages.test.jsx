// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the discipline grid, case list, history and
//              About pages.

import { screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { CASE, DISCIPLINES, servePlayerApi, summary } from "../test/fixtures.js"
import { BRIEFING, servePlay, sessionView } from "../test/playFixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }

describe("Disciplines", () => {
  // Cards with cases link on with their solved progress; empty ones
  // are a plain list below
  it("shows the grid with counts", async () => {
    servePlayerApi()
    renderRoute("/disciplines", signedIn)
    const link = await screen.findByRole("link", {
      name: "1 case Internal Medicine All solved",
    })
    expect(link).toHaveAttribute("href", "/disciplines/internal-medicine")
    screen.getByRole("link", { name: "2 cases Geriatrics Not started" })
    // Empty ones are listed under Coming soon, not as links
    const soon = screen.getByRole("region", { name: "Coming soon" })
    expect(within(soon).getByText("Family Medicine").closest("a")).toBeNull()
    expect(screen.queryByRole("link", { name: /Family Medicine/ })).toBeNull()
  })

  // Many disciplines: a search box filters cards and the coming-soon
  // list, and a long list of playable ones gets compact cards
  it("searches and compacts a long list", async () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      id: `m${i}`,
      slug: `spec-${i}`,
      name: i === 3 ? "Cardiology" : `Specialty ${i}`,
      caseCount: i < 9 ? 2 : 0,
      solvedCount: i === 3 ? 1 : 0,
    }))
    servePlayerApi({ disciplines: many })
    renderRoute("/disciplines", signedIn)
    const card = await screen.findByRole("link", { name: /Cardiology/ })
    // Compact: icon, name and count only, no progress
    expect(card).toHaveAccessibleName("Cardiology 2 cases")

    await userEvent.type(
      screen.getByRole("searchbox", { name: "Search specialties" }),
      "cardio",
    )
    expect(screen.getAllByRole("link", { name: /cases$/ })).toHaveLength(1)
    expect(screen.queryByRole("region", { name: "Coming soon" })).toBeNull()

    await userEvent.clear(screen.getByRole("searchbox"))
    const status = screen.getByRole("status")
    expect(status).toBeEmptyDOMElement()
    await userEvent.type(screen.getByRole("searchbox"), "zebra")
    expect(screen.getByText("No specialties with cases match “zebra”.")).toBe(
      status,
    )
  })

  // A short list has full cards (with progress) and no search box
  it("keeps full cards for a short list", async () => {
    servePlayerApi({
      disciplines: [{ ...DISCIPLINES[2], caseCount: 4, solvedCount: 1 }],
    })
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("link", {
      name: "4 cases Geriatrics 1 of 4 solved",
    })
    expect(screen.queryByRole("searchbox")).toBeNull()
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
    server.use(http.get(apiUrl("/cases/c1"), () => HttpResponse.json(BRIEFING)))
    renderRoute("/disciplines", signedIn)
    const resume = await screen.findByRole("link", { name: "Resume case" })
    expect(resume).toHaveAttribute("href", "/play/s2")
    screen.getByText("7 moves left · 700 pts")
  })

  // A case withdrawn since the attempt began (briefing 404s) gets none
  it("skips a case that is no longer available", async () => {
    servePlayerApi({ sessions: [summary({ id: "s2" })] })
    server.use(
      http.get(apiUrl("/cases/c1"), () =>
        HttpResponse.json({ code: "NOT_FOUND" }, { status: 404 }),
      ),
    )
    renderRoute("/disciplines", signedIn)
    await screen.findByRole("link", { name: /Internal Medicine/ })
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Resume case" })).toBeNull(),
    )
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
  // Signed out, Start a case goes through sign-in, back to the cases
  it("sends visitors to sign in first", async () => {
    const { router } = renderRoute("/")
    await userEvent.click(screen.getByRole("link", { name: "Start a case" }))
    expect(router.state.location.search).toBe("?auth=login&next=%2Fdisciplines")
  })

  // Signed in, it goes straight to the cases
  it("sends players to the cases", async () => {
    servePlayerApi()
    renderRoute("/", signedIn)
    await userEvent.click(screen.getByRole("link", { name: "Start a case" }))
    await screen.findByRole("heading", { name: /Pick your specialty/ })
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
    // The attempt the button opens
    servePlay(sessionView({ id: "s9" }))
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
    servePlay(sessionView({ id: "s3", attempt: 2, status: "submitted" }))
    const { router } = renderRoute("/disciplines/internal-medicine", signedIn)
    const row = (
      await screen.findByText("Solved", { selector: "span" })
    ).closest("li")
    // Rich row: attempts so far and best score
    expect(row).toHaveTextContent("Attempts2")
    expect(row).toHaveTextContent("Best750 pts")
    await userEvent.click(screen.getByRole("button", { name: /Review/ }))
    expect(router.state.location.pathname).toBe("/play/s3")
  })

  // A finished case offers a zero-point replay that starts a
  // practice run; practice runs don't change the case's status
  it("replays a solved case for no points", async () => {
    let posted
    servePlayerApi({
      sessions: [
        summary({
          id: "p1",
          isPractice: true,
          status: "submitted",
          isCorrect: false,
          score: 0,
          canPractice: true,
        }),
        summary({
          id: "s1",
          status: "submitted",
          isCorrect: true,
          score: 900,
          canPractice: true,
        }),
      ],
    })
    server.use(
      http.post(apiUrl("/sessions"), async ({ request }) => {
        posted = await request.json()
        return HttpResponse.json({ id: "p2", caseId: "c1" }, { status: 201 })
      }),
    )
    servePlay(sessionView({ id: "p2", isPractice: true }))
    const { router } = renderRoute("/disciplines/internal-medicine", signedIn)
    const row = (
      await screen.findByText("Solved", { selector: "span" })
    ).closest("li")
    expect(row).toHaveTextContent("Best900 pts")
    await userEvent.click(
      screen.getByRole("button", {
        name: `Replay for no points: ${CASE.title}`,
      }),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe("/play/p2"))
    expect(posted).toEqual({ caseId: "c1", practice: true })
  })

  // A running practice run shows as Practising and resumes, with no
  // second Replay button
  it("resumes a practice run", async () => {
    servePlayerApi({
      sessions: [
        summary({ id: "p1", isPractice: true, canPractice: true }),
        summary({
          id: "s1",
          status: "submitted",
          isCorrect: true,
          score: 900,
          canPractice: true,
        }),
      ],
    })
    renderRoute("/disciplines/internal-medicine", signedIn)
    await screen.findByText("Practising")
    screen.getByRole("button", { name: `Resume practice: ${CASE.title}` })
    expect(screen.queryByRole("button", { name: /Replay/ })).toBeNull()
  })

  // Search shows even for one case; filters narrow by status
  it("searches and filters cases", async () => {
    const solved = { ...CASE, id: "c2", title: "The Silent Fever" }
    servePlayerApi({
      cases: [CASE, solved],
      sessions: [
        summary({
          caseId: "c2",
          status: "submitted",
          isCorrect: true,
          score: 500,
        }),
      ],
    })
    renderRoute("/disciplines/internal-medicine", signedIn)
    await screen.findByRole("searchbox", { name: "Search cases" })
    const group = screen.getByRole("group", { name: "Filter cases" })

    await userEvent.click(within(group).getByRole("button", { name: "Solved" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    screen.getByRole("heading", { name: "The Silent Fever" })

    await userEvent.click(within(group).getByRole("button", { name: "New" }))
    screen.getByRole("heading", { name: CASE.title })
    expect(
      screen.queryByRole("heading", { name: "The Silent Fever" }),
    ).toBeNull()

    await userEvent.click(within(group).getByRole("button", { name: "All" }))
    await userEvent.type(screen.getByRole("searchbox"), "zebra")
    screen.getByText("No cases match \u201czebra\u201d.")
  })

  // A single case still gets the search box
  it("shows search for a single case", async () => {
    servePlayerApi()
    renderRoute("/disciplines/internal-medicine", signedIn)
    await screen.findByRole("searchbox", { name: "Search cases" })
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

    const status = screen.getByRole("status")
    expect(status).toBeEmptyDOMElement()
    await userEvent.clear(search)
    await userEvent.type(search, "zebra")
    expect(screen.getByText("No cases match “zebra”.")).toBe(status)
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

  // A hidden case's attempt is listed but not linked (M13)
  it("does not link attempts on hidden cases", async () => {
    servePlayerApi({
      sessions: [summary({ status: "submitted", visible: false })],
    })
    renderRoute("/history", signedIn)
    const rows = await screen.findAllByRole("row")
    within(rows[1]).getByText(CASE.title)
    within(rows[1]).getByText("No longer available")
    expect(within(rows[1]).queryByRole("link")).toBeNull()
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
