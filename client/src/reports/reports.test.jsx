// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for case problem reports (H5): the player's
//              report form (send, refusals) and the handler queue
//              (rows without reporters, tabs, resolve, reopen), a11y.

import { QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it, vi } from "vitest"
import { AuthContext } from "../auth/auth.js"
import { dropDraft, hasDrafts, keepDraft } from "../lib/drafts.js"
import { createQueryClient } from "../lib/queryClient.js"
import { makeSession } from "../test/fakeAuth.js"
import { a11yViolations } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { ReportProblem } from "./ReportProblem.jsx"
import { ReportQueue } from "./ReportQueue.jsx"

const user = userEvent.setup()
const OPEN = {
  id: "r1",
  case: { id: "c1", title: "The Cough" },
  caseVersion: 3,
  organization: { id: "o1", name: "Northfield University" },
  category: "clinical_error",
  details: "Dose is ten-fold",
  status: "open",
  resolutionNote: null,
  resolvedAt: null,
  createdAt: "2026-11-28T10:00:00Z",
}
const RESOLVED = {
  ...OPEN,
  id: "r2",
  status: "resolved",
  resolutionNote: "Fixed in v4",
  resolvedAt: "2026-11-28T11:00:00Z",
}

// ui inside a fresh query client, signed in
function renderWithQuery(ui) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <AuthContext value={{ session: makeSession() }}>{ui}</AuthContext>
    </QueryClientProvider>,
  )
}

// An API error reply
const refuse = (status, code, message) =>
  HttpResponse.json({ error: { code, message } }, { status })

describe("Report a problem", () => {
  // Fill the form and send it
  async function send() {
    await user.click(
      screen.getByRole("button", { name: "Report a problem with this case" }),
    )
    const dialog = await screen.findByRole("dialog")
    await user.selectOptions(
      within(dialog).getByLabelText("What kind of problem?"),
      "wording",
    )
    await user.type(within(dialog).getByLabelText("What's wrong?"), " Typo ")
    await user.click(
      within(dialog).getByRole("button", { name: "Send report" }),
    )
    return dialog
  }

  // The report reaches the API trimmed, and the player is thanked
  it("sends a report", async () => {
    const bodies = []
    server.use(
      http.post(apiUrl("/cases/c1/reports"), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ id: "r1" }, { status: 201 })
      }),
    )
    const { container } = renderWithQuery(<ReportProblem caseId="c1" />)
    const dialog = await send()
    // Sending is still in flight: the empty region is already there
    const region = within(dialog).getByRole("status")
    expect(await within(dialog).findByText(/won't see your name/)).toBe(region)
    expect(bodies).toEqual([{ category: "wording", details: "Typo" }])
    expect(await a11yViolations(container)).toEqual([])
  })

  // Nothing can be sent without a category and details
  // Two links share one kept report; the other form sent it
  it("doesn't offer a kept report again once it was sent", async () => {
    const userId = makeSession().user.id
    const kept = { category: "wording", details: "Typo" }
    keepDraft(userId, "report:c1", kept)
    renderWithQuery(<ReportProblem caseId="c1" />)
    dropDraft(userId, "report:c1")
    const link = { name: "Report a problem with this case" }
    await user.click(screen.getByRole("button", link))
    expect(screen.getByLabelText("What's wrong?")).toHaveValue("")
  })

  // The first reply comes late, when the next report is being typed
  it("keeps a new report when a cancelled one gets through", async () => {
    const held = Promise.withResolvers()
    let answered = false
    server.use(
      http.post(apiUrl("/cases/c1/reports"), async () => {
        await held.promise
        answered = true
        return HttpResponse.json({ id: "r1" }, { status: 201 })
      }),
    )
    renderWithQuery(<ReportProblem caseId="c1" />)
    const dialog = await send()
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    const link = { name: "Report a problem with this case" }
    await user.click(screen.getByRole("button", link))
    await user.type(screen.getByLabelText("What's wrong?"), "Another")
    held.resolve()
    await waitFor(() => expect(answered).toBe(true))
    // Time for the reply to reach the form, if anything lets it
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
    expect(screen.getByLabelText("What's wrong?")).toHaveValue("Another")
    expect(hasDrafts()).toBe(true)
  })

  it("needs a category and details", async () => {
    renderWithQuery(<ReportProblem caseId="c1" />)
    await user.click(
      screen.getByRole("button", { name: "Report a problem with this case" }),
    )
    const dialog = await screen.findByRole("dialog")
    expect(
      within(dialog).getByRole("button", { name: "Send report" }),
    ).toBeDisabled()
    expect(within(dialog).getByText(/real patients/)).toBeInTheDocument()
  })

  // The server's refusal (open report, daily limit) is shown
  it("shows a refusal", async () => {
    server.use(
      http.post(apiUrl("/cases/c1/reports"), () =>
        refuse(409, "REPORT_OPEN", "You already have an open report"),
      ),
    )
    renderWithQuery(<ReportProblem caseId="c1" />)
    const dialog = await send()
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "You already have an open report",
    )
  })
})

describe("Report queue", () => {
  // GET /reports answered by status; every query string recorded
  function serveQueue() {
    const queries = []
    const moves = []
    server.use(
      http.get(apiUrl("/reports"), ({ request }) => {
        const params = new URL(request.url).searchParams
        queries.push(Object.fromEntries(params))
        const open = params.get("status") === "open"
        return HttpResponse.json({
          reports: [open ? OPEN : RESOLVED],
          total: 1,
          page: 1,
          pageSize: 50,
        })
      }),
      http.post(apiUrl("/reports/:id/:move"), async ({ params, request }) => {
        const body = await request.text()
        moves.push([params.id, params.move, body && JSON.parse(body)])
        return HttpResponse.json(OPEN)
      }),
    )
    return { queries, moves }
  }

  // Open reports show case, version, org and problem; no reporter
  it("lists open reports", async () => {
    serveQueue()
    const { container } = renderWithQuery(<ReportQueue showOrg />)
    expect(await screen.findByText("Dose is ten-fold")).toBeInTheDocument()
    expect(screen.getByText("Clinical error")).toBeInTheDocument()
    expect(
      screen.getByText("Version 3 · Northfield University"),
    ).toBeInTheDocument()
    expect(await a11yViolations(container)).toEqual([])
  })

  // Resolving sends the note, after warning who else can read it
  it("resolves with a note", async () => {
    const { moves } = serveQueue()
    renderWithQuery(<ReportQueue />)
    await user.click(await screen.findByRole("button", { name: "Resolve" }))
    const dialog = await screen.findByRole("dialog")
    const note = within(dialog).getByLabelText("Note (optional)")
    expect(note).toHaveAccessibleDescription(
      "The person who reported this can see the note in their data export.",
    )
    await user.type(note, "Fixed")
    await user.click(within(dialog).getByRole("button", { name: "Resolve" }))
    await vi.waitFor(() =>
      expect(moves).toEqual([["r1", "resolve", { note: "Fixed" }]]),
    )
  })

  // The resolved tab shows the note and can reopen
  it("reopens a resolved report", async () => {
    const { queries, moves } = serveQueue()
    renderWithQuery(<ReportQueue />)
    await screen.findByText("Dose is ten-fold")
    await user.click(screen.getByRole("button", { name: "Resolved" }))
    expect(await screen.findByText("Note: Fixed in v4")).toBeInTheDocument()
    expect(queries.at(-1)).toEqual({ status: "resolved", page: "1" })
    await user.click(screen.getByRole("button", { name: "Reopen" }))
    await vi.waitFor(() => expect(moves).toEqual([["r2", "reopen", ""]]))
  })
})
