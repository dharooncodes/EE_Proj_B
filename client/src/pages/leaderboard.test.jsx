// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the leaderboard (M1) — the board and its two
//              periods, the off, hidden, empty and error states, and
//              a player's nickname and opt-in on Settings.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const ORG = { id: "o1", name: "Northfield University" }

const MINE = {
  nickname: "Calm Otter 100",
  listed: true,
  board: "public",
  boardOrgId: null,
  enabled: true,
}

const ROWS = [
  { rank: 1, nickname: "Swift Heron 317", score: 900, isMe: false },
  { rank: 2, nickname: "Calm Otter 100", score: 400, isMe: true },
]

// An error reply in the API's shape
const apiError = (status, code, message) =>
  HttpResponse.json({ error: { code, message } }, { status })

// Serve the board and the caller's settings; writes update the
// settings. Returns what was requested and sent.
function serveBoard({ mine = MINE, rows = ROWS, recent = [], profile } = {}) {
  servePlayerApi(profile ? { profile } : {})
  let settings = mine
  const seen = { periods: [], listed: [], rolls: 0 }
  server.use(
    http.get(apiUrl("/leaderboard"), ({ request }) => {
      const period = new URL(request.url).searchParams.get("period")
      seen.periods.push(period)
      return HttpResponse.json({
        board: settings.board,
        period,
        rows: period === "30d" ? recent : rows,
      })
    }),
    http.get(apiUrl("/me/leaderboard"), () => HttpResponse.json(settings)),
    http.post(apiUrl("/me/leaderboard/nickname"), () => {
      seen.rolls += 1
      settings = { ...settings, nickname: "Bright Wren 222" }
      return HttpResponse.json(settings)
    }),
    http.put(apiUrl("/me/leaderboard"), async ({ request }) => {
      const sent = await request.json()
      const { listed } = sent
      seen.listed.push(sent)
      settings = { ...settings, listed }
      return HttpResponse.json(settings)
    }),
  )
  return seen
}

describe("Leaderboard page", () => {
  // Rank, name and points, with the viewer's row marked
  it("shows the board", async () => {
    serveBoard()
    renderRoute("/leaderboard", signedIn)
    const table = await screen.findByRole("table", {
      name: "Players ranked by points",
    })
    const mine = within(table).getByRole("row", { name: /Calm Otter 100/ })
    expect(mine).toHaveTextContent("You")
    expect(mine).toHaveTextContent("400")
    expect(
      screen.getByText("Top scores among public players"),
    ).toBeInTheDocument()
  })

  // The second button asks for the last 30 days
  it("switches period", async () => {
    const seen = serveBoard()
    renderRoute("/leaderboard", signedIn)
    await screen.findByRole("table")
    await user.click(screen.getByRole("button", { name: "Last 30 days" }))
    expect(await screen.findByText(/No scores here yet/)).toBeInTheDocument()
    expect(seen.periods).toEqual(["all", "30d"])
  })

  // A university board says whose it is
  it("names the university", async () => {
    serveBoard({
      mine: { ...MINE, board: "org" },
      profile: profileAs("player", ORG),
    })
    renderRoute("/leaderboard", signedIn)
    expect(
      await screen.findByText("Top scores at Northfield University"),
    ).toBeInTheDocument()
  })

  // An unlisted player is pointed at Settings
  it("tells a hidden player how to appear", async () => {
    serveBoard({ mine: { ...MINE, listed: false }, rows: [] })
    renderRoute("/leaderboard", signedIn)
    expect(
      await screen.findByRole("link", { name: "Choose to appear in Settings" }),
    ).toHaveAttribute("href", "/settings")
  })

  // A listed player with no points is told why they're missing
  it("explains a missing row", async () => {
    serveBoard({ rows: [ROWS[0]] })
    renderRoute("/leaderboard", signedIn)
    expect(
      await screen.findByText(/once you score points in this period/),
    ).toBeInTheDocument()
  })

  // Staff never get the player prompts
  it("shows staff the board without prompts", async () => {
    serveBoard({
      mine: { ...MINE, nickname: null, listed: false, board: "org" },
      rows: [ROWS[0]],
      profile: profileAs("author", ORG),
    })
    renderRoute("/leaderboard", signedIn)
    await screen.findByRole("table")
    expect(screen.queryByText(/not on this board/)).not.toBeInTheDocument()
  })

  // A switched-off board is never requested
  it("says when the board is off", async () => {
    const seen = serveBoard({
      mine: { ...MINE, board: "org", enabled: false },
    })
    renderRoute("/leaderboard", signedIn)
    expect(await screen.findByText("Leaderboard is off")).toBeInTheDocument()
    expect(seen.periods).toEqual([])
  })

  // Switched off since the settings were read: they are read again
  it("catches up when the board is switched off", async () => {
    serveBoard()
    let enabled = true
    server.use(
      http.get(apiUrl("/me/leaderboard"), () =>
        HttpResponse.json({ ...MINE, board: "org", enabled }),
      ),
      http.get(apiUrl("/leaderboard"), () => {
        enabled = false
        return apiError(409, "LEADERBOARD_OFF", "Off")
      }),
    )
    renderRoute("/leaderboard", signedIn)
    expect(await screen.findByText("Leaderboard is off")).toBeInTheDocument()
  })

  // A failed load offers another try
  it("reports a failed load", async () => {
    serveBoard()
    server.use(
      http.get(apiUrl("/leaderboard"), () => apiError(403, "FORBIDDEN", "No")),
    )
    renderRoute("/leaderboard", signedIn)
    expect(
      await screen.findByText("Could not load the leaderboard."),
    ).toBeInTheDocument()
  })

  it("is accessible", async () => {
    serveBoard()
    const { container } = renderRoute("/leaderboard", signedIn)
    await screen.findByRole("table")
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Leaderboard settings", () => {
  const NEW = { ...MINE, nickname: null, listed: false }
  // The opt-in switch, once the section has loaded
  const toggle = () =>
    screen.findByRole("switch", { name: "Show me on the leaderboard" })

  // Without a name the switch is disabled; getting one enables it
  it("gets a name, then lists the player", async () => {
    const seen = serveBoard({ mine: NEW })
    renderRoute("/settings", signedIn)
    expect(await toggle()).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Get a name" }))
    expect(await screen.findByText("Bright Wren 222")).toBeInTheDocument()
    expect(seen.rolls).toBe(1)

    await user.click(await toggle())
    expect(
      await screen.findByRole("switch", { checked: true, name: /Show me/ }),
    ).toBeInTheDocument()
    expect(seen.listed).toEqual([{ listed: true, boardOrgId: null }])
  })

  // A listed player can hide again
  it("hides the player", async () => {
    const seen = serveBoard()
    renderRoute("/settings", signedIn)
    await user.click(await toggle())
    expect(
      await screen.findByRole("switch", { checked: false, name: /Show me/ }),
    ).toBeInTheDocument()
    expect(seen.listed).toEqual([{ listed: false, boardOrgId: null }])
  })

  // A student whose university board is off can still choose
  it("notes a board that is off", async () => {
    serveBoard({ mine: { ...MINE, board: "org", enabled: false } })
    renderRoute("/settings", signedIn)
    expect(
      await screen.findByText(/hasn't turned its leaderboard on yet/),
    ).toBeInTheDocument()
    expect(await toggle()).toBeEnabled()
  })

  // A refused change is reported
  it("reports a failed save", async () => {
    serveBoard()
    server.use(
      http.put(apiUrl("/me/leaderboard"), () =>
        apiError(409, "NICKNAME_REQUIRED", "Get a nickname first"),
      ),
    )
    renderRoute("/settings", signedIn)
    await user.click(await toggle())
    expect(
      await screen.findByText("Not saved: Get a nickname first"),
    ).toBeInTheDocument()
  })

  // Staff are never ranked, so they get no section
  it("is hidden from staff", async () => {
    serveBoard({ profile: profileAs("author", ORG) })
    renderRoute("/settings", signedIn)
    await screen.findByRole("heading", { name: "Theme" })
    expect(
      screen.queryByRole("heading", { name: "Leaderboard" }),
    ).not.toBeInTheDocument()
  })

  it("is accessible", async () => {
    serveBoard()
    const { container } = renderRoute("/settings", signedIn)
    await toggle()
    expect(await a11yViolations(container)).toEqual([])
  })
})
