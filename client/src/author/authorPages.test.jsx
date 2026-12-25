// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the author's case list and the case editor —
//              creating, saving, problems, conflicts, locks, submitting,
//              deleting and the unsaved-changes guard.

import { onlineManager } from "@tanstack/react-query"
import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, delay, http } from "msw"
import { describe, expect, it } from "vitest"
import { NO_PHI_AUTHOR } from "../components/NoPhiReminder.jsx"
import { hasDrafts } from "../lib/drafts.js"
import { keys } from "../lib/queries.js"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { DISCIPLINES, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()

const CATEGORIES = [
  {
    id: "cat-adr",
    slug: "adverse-drug-reaction",
    name: "Adverse Drug Reaction",
  },
  { id: "cat-inf", slug: "infection", name: "Infection" },
]

// A stored draft as GET /author/cases/:id returns it
const DOC = {
  id: "case-1",
  status: "draft",
  version: 1,
  organization: { id: "o1", name: "Northfield University" },
  hasAttempts: false,
  updatedAt: "2026-11-03T10:00:00Z",
  nextStatuses: ["in_review"],
  clinicalReviewerName: null,
  clinicalReviewerCredentials: null,
  clinicalReviewedOn: null,
  contentChangedAt: "2026-11-03T10:00:00Z",
  reviewState: "missing",
  reviewDueOn: null,
  canRecordReview: true,
  title: "Sudden breathlessness",
  summary: "Short of breath after surgery.",
  disciplineId: "d1",
  difficulty: "medium",
  visibility: "org",
  startingMoves: 10,
  hintLimit: 1,
  correctCategoryId: "cat-adr",
  patientName: "Ada Patient",
  patientAge: 54,
  patientSex: "Female",
  patientOccupation: null,
  history: [{ id: "h1", section: "Presenting complaint", body: "Dyspnoea" }],
  vitals: [{ id: "v1", label: "SpO2", value: "89", unit: "%" }],
  timeline: [
    { id: "t1", source: "nurse", storyDay: 1, storyTime: "08:30", body: "In" },
  ],
  actions: [
    {
      id: "a1",
      kind: "investigation",
      label: "CTPA",
      cost: 2,
      resultTitle: "CTPA",
      resultBody: "Clot",
      resultMedicalDetail: null,
    },
  ],
  symptoms: [
    { id: "s1", name: "Chest pain", isKeySymptom: true, revealedBy: null },
  ],
}

// One row of GET /author/cases
const ROW = {
  id: "case-1",
  title: DOC.title,
  discipline: { slug: "internal-medicine", name: "Internal Medicine" },
  status: "draft",
  visibility: "org",
  version: 1,
  organization: DOC.organization,
  authorName: "Dr. Hannah Abbott",
  hasAttempts: false,
  updatedAt: DOC.updatedAt,
  clinicalReviewedOn: null,
  reviewState: "missing",
  reviewDueOn: null,
}

// An error reply in the API's shape
const apiError = (status, code, message, problems) =>
  HttpResponse.json(
    { error: { code, message, ...(problems && { problems }) } },
    { status },
  )

// The author API around doc; returns the bodies the client sent
function serveAuthor({ doc = DOC, rows = [ROW], role = "author" } = {}) {
  servePlayerApi({ profile: profileAs(role) })
  const sent = { list: [], put: [], post: [], status: [], review: [] }
  server.use(
    http.get(apiUrl("/hypothesis-categories"), () =>
      HttpResponse.json(CATEGORIES),
    ),
    http.get(apiUrl("/disciplines"), () => HttpResponse.json(DISCIPLINES)),
    http.get(apiUrl("/author/cases"), ({ request }) => {
      sent.list.push(new URL(request.url).search)
      return HttpResponse.json(rows)
    }),
    http.get(apiUrl("/author/cases/:id"), () => HttpResponse.json(doc)),
    http.post(apiUrl("/author/cases"), async ({ request }) => {
      sent.post.push(await request.json())
      return HttpResponse.json({ ...DOC, id: "case-new" }, { status: 201 })
    }),
    http.put(apiUrl("/author/cases/:id"), async ({ request }) => {
      const body = await request.json()
      sent.put.push(body)
      return HttpResponse.json({ ...doc, ...body, version: doc.version + 1 })
    }),
    http.put(
      apiUrl("/author/cases/:id/clinical-review"),
      async ({ request }) => {
        const body = await request.json()
        sent.review.push(body)
        return HttpResponse.json({
          ...doc,
          clinicalReviewerName: body.reviewerName,
          clinicalReviewerCredentials: body.reviewerCredentials,
          clinicalReviewedOn: body.reviewedOn,
          reviewState: "current",
          reviewDueOn: "2028-11-03",
        })
      },
    ),
    http.post(apiUrl("/author/cases/:id/status"), async ({ request }) => {
      const body = await request.json()
      sent.status.push(body)
      return HttpResponse.json({
        ...doc,
        status: body.to,
        nextStatuses: [],
      })
    }),
  )
  return sent
}

// Wait for the editor to show the loaded case
const editorReady = () =>
  screen.findByRole("heading", { level: 1, name: DOC.title })

// Show one editor section from the sidebar (one is visible at a time)
const openSection = (name) =>
  user.click(
    within(screen.getByRole("navigation", { name: "Sections" })).getByRole(
      "button",
      { name: new RegExp(`^${name}`) },
    ),
  )

describe("Author case list", () => {
  // Rows link to the editor; filters ask the server for one status
  it("lists cases and filters by status", async () => {
    const sent = serveAuthor()
    renderRoute("/author", signedIn)
    const link = await screen.findByRole("link", { name: DOC.title })
    expect(link).toHaveAttribute("href", "/author/cases/case-1")
    expect(screen.getByText("Dr. Hannah Abbott")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "In review" }))
    await waitFor(() => expect(sent.list).toContain("?status=in_review"))
    expect(screen.getByRole("button", { name: "In review" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
  })

  // Admins see which organisation owns each case
  it("shows the organisation to admins", async () => {
    serveAuthor({ role: "admin" })
    renderRoute("/author", signedIn)
    expect(
      await screen.findByRole("columnheader", { name: "Organisation" }),
    ).toBeInTheDocument()
  })

  // A case whose author deleted their account says so (S21)
  it("labels cases of deleted authors", async () => {
    serveAuthor({ role: "admin", rows: [{ ...ROW, authorName: null }] })
    renderRoute("/author", signedIn)
    expect(await screen.findByText("Deleted user")).toBeInTheDocument()
  })

  // Each row shows its clinical review state; the re-review
  // filter keeps overdue and outdated ones (H6)
  it("shows review state and filters reviews to redo", async () => {
    const overdue = {
      ...ROW,
      id: "case-2",
      title: "Old case",
      status: "published",
      clinicalReviewedOn: "2024-01-10",
      reviewState: "overdue",
      reviewDueOn: "2026-01-10",
    }
    const outdated = {
      ...overdue,
      id: "case-3",
      title: "Edited case",
      status: "draft",
      reviewState: "outdated",
    }
    serveAuthor({ role: "admin", rows: [ROW, overdue, outdated] })
    renderRoute("/author", signedIn)
    await screen.findByRole("link", { name: "Old case" })
    expect(screen.getByText("Not reviewed")).toBeInTheDocument()
    expect(
      screen.getByText("Review overdue", { selector: "span" }),
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Needs re-review" }))
    expect(screen.queryByRole("link", { name: DOC.title })).toBeNull()
    expect(screen.getByRole("link", { name: "Old case" })).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Edited case" }),
    ).toBeInTheDocument()
  })

  it("is accessible", async () => {
    serveAuthor()
    const { container } = renderRoute("/author", signedIn)
    await screen.findByRole("link", { name: DOC.title })
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Case editor: new case", () => {
  // A draft is created from the form, then opened by its id
  it("creates a draft", async () => {
    const sent = serveAuthor()
    const { router } = renderRoute("/author/cases/new", signedIn)
    await user.type(await screen.findByLabelText("Title"), "New one")
    await user.selectOptions(await screen.findByLabelText("Discipline"), "d1")
    await openSection("Patient & vitals")
    await user.type(screen.getByLabelText("Patient name"), "Ben")
    await user.type(screen.getByLabelText("Age"), "40")
    await user.type(screen.getByLabelText("Sex"), "Male")
    await user.click(screen.getByRole("button", { name: "Create draft" }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/author/cases/case-new"),
    )
    expect(sent.post[0]).toMatchObject({
      title: "New one",
      disciplineId: "d1",
      patientAge: 40,
      correctCategoryId: null,
      history: [],
    })
  })

  // Blank numbers are caught before anything is sent
  it("checks numbers locally", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/new", signedIn)
    await user.click(
      await screen.findByRole("button", { name: "Create draft" }),
    )
    const problems = await screen.findByRole("alert")
    expect(problems).toHaveTextContent("Age: Enter a whole number")
    expect(problems).not.toHaveTextContent("patientAge")
    expect(sent.post).toEqual([])
    // The sidebar counts it against its section
    const sections = screen.getByRole("navigation", { name: "Sections" })
    within(sections).getByRole("button", {
      name: "Patient & vitals, 1 problem",
    })
    await openSection("Patient & vitals")
    expect(screen.getByLabelText("Age")).toHaveAttribute("aria-invalid", "true")
  })
})

describe("Case editor: sections", () => {
  // One section at a time; Next/Back and the sidebar move between them
  it("shows one section at a time", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const sections = screen.getByRole("navigation", { name: "Sections" })
    expect(
      within(sections).getByRole("button", { name: /^Basics/ }),
    ).toHaveAttribute("aria-current", "step")
    expect(screen.queryByLabelText("Patient name")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Patient & vitals →" }))
    expect(screen.getByLabelText("Patient name")).toHaveValue("Ada Patient")
    expect(screen.queryByLabelText("Title")).toBeNull()

    await user.click(screen.getByRole("button", { name: "← Basics" }))
    expect(screen.getByLabelText("Title")).toHaveValue(DOC.title)
  })

  // Sections with content are ticked; empty ones are not
  it("ticks started sections", async () => {
    serveAuthor()
    renderRoute("/author/cases/new", signedIn)
    const sections = await screen.findByRole("navigation", {
      name: "Sections",
    })
    within(sections).getByRole("button", { name: "History" })
    await user.type(screen.getByLabelText("Title"), "New one")
    within(sections).getByRole("button", { name: "Basics, started" })
  })

  // H11: patient-facing sections remind authors not to add PHI
  it("reminds authors not to add identifiable data", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    expect(screen.queryByText(NO_PHI_AUTHOR)).toBeNull()
    for (const name of ["Patient & vitals", "History", "Timeline"]) {
      await openSection(name)
      screen.getByText(NO_PHI_AUTHOR)
    }
  })

  // No axe violations in the sectioned editor
  it("is accessible", async () => {
    serveAuthor()
    const { container } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Case editor: saving", () => {
  // Edits mark the form unsaved; a save sends ids and the version
  it("saves changes", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    expect(screen.getByText("Saved · v1")).toBeInTheDocument()

    await user.type(screen.getByLabelText("Title"), " (revised)")
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText("Saved · v2")).toBeInTheDocument()
    expect(sent.put[0]).toMatchObject({
      version: 1,
      title: "Sudden breathlessness (revised)",
      history: [{ id: "h1", section: "Presenting complaint" }],
    })
  })

  // Too many saves: the wait is shown and the edits stay (S16)
  it("keeps unsaved changes after a rate limit", async () => {
    serveAuthor()
    const message = "Too many requests — try again in 20 seconds."
    server.use(
      http.put(apiUrl("/author/cases/:id"), () =>
        HttpResponse.json(
          { error: { code: "RATE_LIMITED", message } },
          { status: 429, headers: { "Retry-After": "20" } },
        ),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), " (revised)")
    await user.click(screen.getByRole("button", { name: "Save" }))

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByLabelText("Title")).toHaveValue(
      "Sudden breathlessness (revised)",
    )
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument()
  })

  // A new investigation can reveal a symptom before either is saved
  it("links a symptom to a new action", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await openSection("Investigations")
    await user.click(screen.getByRole("button", { name: "Add action" }))
    const action = screen.getByRole("group", { name: "Action 2" })
    await user.type(within(action).getByLabelText("Label"), "D-dimer")

    await openSection("Symptoms")
    await user.click(screen.getByRole("button", { name: "Add symptom" }))
    const symptom = screen.getByRole("group", { name: "Symptom 2" })
    await user.type(within(symptom).getByLabelText("Name"), "Raised D-dimer")
    await user.selectOptions(
      within(symptom).getByLabelText("Revealed by"),
      "D-dimer",
    )
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(sent.put).toHaveLength(1))
    const [, newAction] = sent.put[0].actions
    expect(newAction.id).toBeUndefined()
    expect(sent.put[0].symptoms[1].revealedBy).toBe(newAction.key)
  })

  // Rows move with buttons; consults are always free
  it("moves rows and keeps consults free", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await openSection("Investigations")
    await user.click(screen.getByRole("button", { name: "Add action" }))
    const second = screen.getByRole("group", { name: "Action 2" })
    await user.selectOptions(within(second).getByLabelText("Kind"), "consult")
    expect(within(second).getByLabelText("Cost in moves")).toHaveValue("0")
    await user.click(screen.getByRole("button", { name: "Move Action 2 up" }))
    expect(
      screen.getByRole("button", { name: "Move Action 1 up" }),
    ).toBeDisabled()
    await user.click(screen.getByRole("button", { name: "Save" }))

    await waitFor(() => expect(sent.put).toHaveLength(1))
    expect(sent.put[0].actions.map((a) => [a.kind, a.cost])).toEqual([
      ["consult", 0],
      ["investigation", 2],
    ])
  })

  // Server problems are listed, mark their inputs and link to them
  // (the link opens the input's section first)
  it("shows the server's problems", async () => {
    serveAuthor()
    server.use(
      http.put(apiUrl("/author/cases/:id"), () =>
        apiError(400, "INVALID_CASE", "1 problem in this case", [
          {
            field: "actions[0].label",
            message: "Another action has this label",
          },
        ]),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))

    const list = await screen.findByRole("alert")
    expect(list).toHaveTextContent("Please fix these first")
    await user.click(
      within(list).getByRole("link", { name: "Action 1: Label" }),
    )
    const label = within(
      screen.getByRole("group", { name: "Action 1" }),
    ).getByLabelText("Label")
    expect(label).toHaveFocus()
    expect(label).toHaveAttribute("aria-invalid", "true")
    expect(label).toHaveAccessibleDescription("Another action has this label")
  })

  // Someone else saved first: say so, and reload on request
  it("handles an edit conflict", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    server.use(
      http.put(apiUrl("/author/cases/:id"), () =>
        apiError(409, "EDIT_CONFLICT", "Someone else saved this case"),
      ),
      http.get(apiUrl("/author/cases/:id"), () =>
        HttpResponse.json({ ...DOC, version: 3, title: "Their title" }),
      ),
    )
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(
      await screen.findByText(/A newer version of this case was saved/),
    ).toBeInTheDocument()

    await loadLatest()
    expect(await screen.findByDisplayValue("Their title")).toBeInTheDocument()
    expect(screen.queryByText(/A newer version of this case/)).toBeNull()
    expect(screen.getByText("Saved · v3")).toBeInTheDocument()
  })
})

// Load the latest version from the conflict message, and confirm
async function loadLatest() {
  await user.click(screen.getByRole("button", { name: "Load latest version" }))
  await user.click(screen.getByRole("button", { name: "Load latest" }))
}

describe("Case editor: keeping unsaved changes", () => {
  const MINE = `${DOC.title}!`

  // Open the case, type in the title unless clean, then refetch the
  // case with reply() as the server's answer
  async function refetchWith(reply, { clean = false } = {}) {
    const sent = serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    if (!clean) await user.type(screen.getByLabelText("Title"), "!")
    server.use(http.get(apiUrl("/author/cases/:id"), reply))
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.authorCase("case-1") }),
    )
    return sent
  }

  // A colleague's saved version
  const theirs = () =>
    HttpResponse.json({ ...DOC, version: 3, title: "Their title" })

  // A refusal that isn't retried, standing in for any failed refetch
  const refused = () => apiError(403, "FORBIDDEN", "x")

  // A colleague's save arrives: keep the text, but don't let it save
  it("keeps the text when a newer version arrives", async () => {
    await refetchWith(theirs)
    await screen.findByText(/A newer version of this case was saved/)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled()

    await loadLatest()
    expect(await screen.findByDisplayValue("Their title")).toBeInTheDocument()
    expect(screen.getByText("Saved · v3")).toBeInTheDocument()
  })

  // Nothing unsaved: just show the newer version
  it("shows a newer version when nothing is unsaved", async () => {
    await refetchWith(theirs, { clean: true })
    expect(await screen.findByDisplayValue("Their title")).toBeInTheDocument()
    expect(screen.queryByText(/A newer version of this case/)).toBeNull()
  })

  // A failed refetch changes nothing, and saving still works
  it("keeps the text when a refetch fails", async () => {
    const sent = await refetchWith(refused)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByText("Saved · v2")).toBeInTheDocument()
    expect(sent.put[0]).toMatchObject({ version: 1, title: MINE })
  })

  // Loading the latest version fails: say so and keep the text
  it("keeps the text when the latest version won't load", async () => {
    await refetchWith(theirs)
    await screen.findByText(/A newer version of this case was saved/)
    server.use(http.get(apiUrl("/author/cases/:id"), refused))
    await loadLatest()
    await screen.findByText(/Could not load the latest version/)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
  })

  // The case was deleted meanwhile: the text can still be copied
  it("keeps the text when the case is gone", async () => {
    await refetchWith(() => apiError(404, "NOT_FOUND", "x"))
    await screen.findByText(/This case is no longer available/)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  // A refused save stops counting once the form holds the new version
  it("saves again after a conflict clears by itself", async () => {
    const sent = serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    server.use(
      http.put(
        apiUrl("/author/cases/:id"),
        () => apiError(409, "EDIT_CONFLICT", "x"),
        { once: true },
      ),
      http.get(apiUrl("/author/cases/:id"), theirs),
    )
    const title = screen.getByLabelText("Title")
    await user.type(title, "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText(/A newer version of this case was saved/)

    await user.type(title, "{Backspace}")
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.authorCase("case-1") }),
    )
    await screen.findByDisplayValue("Their title")
    expect(screen.queryByRole("alert")).toBeNull()
    await user.type(title, "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() =>
      expect(sent.put[0]).toMatchObject({ version: 3, title: "Their title!" }),
    )
  })

  // An old refused save must not hide why a later submit failed
  it("shows a submit error after a conflict has cleared", async () => {
    serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    server.use(
      http.put(apiUrl("/author/cases/:id"), () =>
        apiError(409, "EDIT_CONFLICT", "x"),
      ),
      http.get(apiUrl("/author/cases/:id"), theirs),
      http.post(apiUrl("/author/cases/:id/status"), () =>
        apiError(403, "FORBIDDEN", "Not allowed"),
      ),
    )
    const title = screen.getByLabelText("Title")
    await user.type(title, "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText(/A newer version of this case was saved/)
    await user.type(title, "{Backspace}")
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.authorCase("case-1") }),
    )
    await screen.findByDisplayValue("Their title")
    expect(screen.queryByRole("alert")).toBeNull()

    await submitForReview()
    expect(await screen.findByRole("alert")).toBeInTheDocument()
  })

  // A colleague submitted it: the text is locked but can be copied
  it("keeps the text when the case gets locked", async () => {
    await refetchWith(() =>
      HttpResponse.json({ ...DOC, status: "in_review", nextStatuses: [] }),
    )
    await screen.findByText(/The case was locked before you saved/)
    const title = screen.getByLabelText("Title")
    expect(title).toHaveValue(MINE)
    expect(title).toBeEnabled()
    expect(title).toHaveAttribute("readonly")
  })

  // Offline: refuse at once, not wipe the text on reconnecting
  it("doesn't load the latest version while offline", async () => {
    await refetchWith(theirs)
    await screen.findByText(/A newer version of this case was saved/)
    act(() => onlineManager.setOnline(false))
    try {
      await loadLatest()
      await screen.findByText(/Could not load the latest version/)
    } finally {
      act(() => onlineManager.setOnline(true))
    }
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
  })

  // A refetch may see our save before its own reply arrives
  it("waits for its own save before calling a conflict", async () => {
    serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    let release
    const held = new Promise((resolve) => (release = resolve))
    const saved = { ...DOC, version: 2, title: MINE }
    server.use(
      http.put(apiUrl("/author/cases/:id"), async () => {
        await held
        return HttpResponse.json(saved)
      }),
      http.get(apiUrl("/author/cases/:id"), () => HttpResponse.json(saved)),
    )
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.authorCase("case-1") }),
    )
    expect(queryClient.getQueryData(keys.authorCase("case-1")).version).toBe(2)
    expect(screen.queryByRole("alert")).toBeNull()
    release()
    expect(await screen.findByText("Saved · v2")).toBeInTheDocument()
  })

  // Our own save is never mistaken for a colleague's
  it("shows no conflict during our own save", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const seen = []
    const observer = new MutationObserver(() =>
      seen.push(document.body.textContent.includes("A newer version")),
    )
    observer.observe(document.body, { childList: true, subtree: true })
    server.use(
      http.put(apiUrl("/author/cases/:id"), async ({ request }) => {
        const body = await request.json()
        await delay(50)
        // The server tidies text, so the reply differs from the form
        return HttpResponse.json({ ...DOC, ...body, title: "Tidy", version: 2 })
      }),
    )
    await user.type(screen.getByLabelText("Title"), " ")
    await user.click(screen.getByRole("button", { name: "Save" }))
    expect(await screen.findByText("Saved · v2")).toBeInTheDocument()
    observer.disconnect()
    expect(screen.getByLabelText("Title")).toHaveValue("Tidy")
    expect(seen).not.toContain(true)
  })
})

describe("Case editor: review fixes", () => {
  // The server orders timeline (by day) and symptoms (by reveal), so
  // the editor doesn't offer moves it can't keep
  it("offers no moves for server-ordered lists", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await openSection("Timeline")
    screen.getByRole("group", { name: "Event 1" })
    expect(screen.queryByRole("button", { name: "Move Event 1 up" })).toBeNull()
    await openSection("Symptoms")
    screen.getByRole("group", { name: "Symptom 1" })
    expect(
      screen.queryByRole("button", { name: "Move Symptom 1 down" }),
    ).toBeNull()
    await openSection("Investigations")
    expect(
      screen.getByRole("button", { name: "Move Action 1 up" }),
    ).toBeInTheDocument()
  })

  // Nothing can be typed while a save is on its way
  it("locks the form while saving", async () => {
    serveAuthor()
    let release
    server.use(
      http.put(apiUrl("/author/cases/:id"), async ({ request }) => {
        const body = await request.json()
        await new Promise((resolve) => {
          release = resolve
        })
        return HttpResponse.json({ ...DOC, ...body, version: 2 })
      }),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeDisabled())
    await openSection("Investigations")
    expect(screen.getByRole("button", { name: "Add action" })).toBeDisabled()
    release()
    expect(await screen.findByText("Saved · v2")).toBeInTheDocument()
    await openSection("Basics")
    expect(screen.getByLabelText("Title")).toBeEnabled()
  })

  // A refused delete is explained and the editor stays put
  it("reports a refused delete", async () => {
    serveAuthor()
    server.use(
      http.delete(apiUrl("/author/cases/:id"), () =>
        apiError(409, "CASE_HAS_ATTEMPTS", "Players have attempted this case"),
      ),
    )
    const { router } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const dialog = screen.getByRole("dialog", { name: "Delete this draft?" })
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Players have attempted this case",
    )
    expect(router.state.location.pathname).toBe("/author/cases/case-1")
  })
})

// Click Submit for review, then tick the patient-information box and
// confirm in the dialog that opens
async function submitForReview() {
  await user.click(screen.getByRole("button", { name: "Submit for review" }))
  const dialog = screen.getByRole("dialog", { name: "Submit for review?" })
  const confirm = within(dialog).getByRole("button", { name: "Submit" })
  expect(confirm).toBeDisabled()
  await user.click(
    within(dialog).getByLabelText(/no identifiable patient information/),
  )
  await user.click(confirm)
}

describe("Case editor: review and locks", () => {
  // Gaps found on submit are listed under their own title
  it("lists what a case needs before review", async () => {
    serveAuthor()
    server.use(
      http.post(apiUrl("/author/cases/:id/status"), () =>
        apiError(422, "CASE_NOT_READY", "1 problem in this case", [
          { field: "actions", message: "Add at least 2 investigations" },
        ]),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await submitForReview()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not ready for review yet",
    )
    // A whole-list problem shows at the top of that list's section
    await openSection("Investigations")
    screen.getByText("Add at least 2 investigations")
  })

  // Submitting saves pending edits first, then locks the form
  it("submits for review", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    await submitForReview()

    expect(
      await screen.findByText(/in review, so editing is locked/),
    ).toBeInTheDocument()
    expect(sent.put).toHaveLength(1)
    expect(sent.status).toEqual([
      { version: 2, to: "in_review", note: null, attestNoPatientData: true },
    ])
    expect(screen.getByLabelText("Title")).toHaveAttribute("readonly")
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull()
  })

  // A colleague saved first: nothing is submitted, the newer version
  // loads, and the reason stays on screen
  it("won't submit a version the author hasn't seen", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    server.use(
      http.post(
        apiUrl("/author/cases/:id/status"),
        async ({ request }) => {
          sent.status.push(await request.json())
          return apiError(409, "EDIT_CONFLICT", "It has changed")
        },
        { once: true },
      ),
      http.get(apiUrl("/author/cases/:id"), () =>
        HttpResponse.json({ ...DOC, version: 3, title: "Their title" }),
      ),
    )
    await submitForReview()
    expect(await screen.findByDisplayValue("Their title")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("It has changed")
    await submitForReview()
    await waitFor(() =>
      expect(sent.status.map((s) => s.version)).toEqual([1, 3]),
    )
  })

  // A refused delete no longer matters once a save works
  it("clears a delete error after a save", async () => {
    const sent = serveAuthor()
    server.use(
      http.delete(apiUrl("/author/cases/:id"), () =>
        apiError(500, "INTERNAL", "Broken"),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const dialog = screen.getByRole("dialog", { name: "Delete this draft?" })
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))
    await screen.findByRole("alert")
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sent.put).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
  })

  // An old submit refusal must not hide why a delete failed
  it("shows why a delete failed after a refused submit", async () => {
    serveAuthor()
    server.use(
      http.post(apiUrl("/author/cases/:id/status"), () =>
        apiError(409, "EDIT_CONFLICT", "It has changed"),
      ),
      http.delete(apiUrl("/author/cases/:id"), () =>
        apiError(409, "CASE_HAS_ATTEMPTS", "Players have attempted it"),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await submitForReview()
    await screen.findByText("It has changed")
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const dialog = screen.getByRole("dialog", { name: "Delete this draft?" })
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))
    expect(
      await screen.findByText("Players have attempted it"),
    ).toBeInTheDocument()
    expect(screen.queryByText("It has changed")).toBeNull()
  })

  // A newer version loading behind the open dialog hasn't been read,
  // so the submit still names the older one
  it("submits the version the dialog was opened on", async () => {
    const sent = serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.click(screen.getByRole("button", { name: "Submit for review" }))
    act(() =>
      queryClient.setQueryData(keys.authorCase("case-1"), {
        ...DOC,
        version: 3,
        title: "Their title",
      }),
    )
    await screen.findByDisplayValue("Their title")
    const dialog = screen.getByRole("dialog", { name: "Submit for review?" })
    await user.click(within(dialog).getByRole("checkbox"))
    await user.click(within(dialog).getByRole("button", { name: "Submit" }))
    await waitFor(() => expect(sent.status[0]?.version).toBe(1))
  })

  // A played case keeps its rows and frozen fields
  it("locks what past attempts depend on", async () => {
    serveAuthor({ doc: { ...DOC, hasAttempts: true } })
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    expect(
      screen.getByText(/Players have attempted this case/),
    ).toBeInTheDocument()
    await openSection("Investigations")
    expect(screen.queryByRole("button", { name: "Remove Action 1" })).toBeNull()
    const action = screen.getByRole("group", { name: "Action 1" })
    expect(within(action).getByLabelText("Cost in moves")).toBeDisabled()
    expect(within(action).getByLabelText("Label")).toBeEnabled()
    await openSection("Answer")
    expect(screen.getByLabelText("Correct answer")).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
  })
})

describe("Case editor: when the session ends", () => {
  const MINE = `${DOC.title}!`

  // Type in a case's title, then lose the session without signing out
  async function editThenExpire(path = "/author/cases/case-1") {
    const sent = serveAuthor()
    const { router } = renderRoute(path, signedIn)
    await screen.findByLabelText("Title")
    await user.type(screen.getByLabelText("Title"), "!")
    act(() => fakeAuth.setSession(null))
    await screen.findByRole("dialog", { name: "Sign in" })
    return { router, sent }
  }

  // Sign in (as this user) and open the case again
  async function comeBack(router, session = makeSession()) {
    await act(async () => {
      fakeAuth.setSession(session)
      await router.navigate("/author/cases/case-1")
    })
    await screen.findByLabelText("Title")
  }

  // The same user finds the edits where they left them, and can save
  it("brings the edits back for the same user", async () => {
    const { router, sent } = await editThenExpire()
    screen.getByText(/Your unsaved changes are kept in this tab/)
    await comeBack(router)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    screen.getByText(/We kept the changes you hadn't saved/)

    await user.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(sent.put).toHaveLength(1))
    expect(sent.put[0]).toMatchObject({ title: MINE, version: 1 })
  })

  // Another user sees the saved case, and the edits are gone for good
  it("never shows the edits to another user", async () => {
    const { router } = await editThenExpire()
    await comeBack(router, makeSession({ id: "someone-else" }))
    expect(screen.getByLabelText("Title")).toHaveValue(DOC.title)

    act(() => fakeAuth.setSession(null))
    await comeBack(router)
    expect(screen.getByLabelText("Title")).toHaveValue(DOC.title)
  })

  // Another tab can swap the user without a sign-out in between
  it("clears the page when the user changes under it", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await screen.findByLabelText("Title")
    await user.type(screen.getByLabelText("Title"), "!")
    act(() => fakeAuth.setSession(makeSession({ id: "someone-else" })))
    expect(await screen.findByDisplayValue(DOC.title)).toBeInTheDocument()
    expect(screen.queryByDisplayValue(MINE)).toBeNull()
  })

  // A case that was never saved has no id yet
  it("brings back an unsaved new case", async () => {
    const { router } = await editThenExpire("/author/cases/new")
    await act(async () => {
      fakeAuth.setSession(makeSession())
      await router.navigate("/author/cases/new")
    })
    await screen.findByLabelText("Title")
    expect(screen.getByLabelText("Title")).toHaveValue("!")
  })

  // A colleague saved meanwhile: the usual conflict, nothing overwritten
  it("reports a newer version saved in the meantime", async () => {
    const { router } = await editThenExpire()
    server.use(
      http.get(apiUrl("/author/cases/:id"), () =>
        HttpResponse.json({ ...DOC, version: 3, title: "Their title" }),
      ),
    )
    await comeBack(router)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    await screen.findByText(/A newer version of this case was saved/)
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
  })

  // Deleted meanwhile: the text can still be copied out
  it("shows the edits of a case that has gone", async () => {
    const { router } = await editThenExpire()
    let loads = 0
    server.use(
      http.get(apiUrl("/author/cases/:id"), () => {
        loads += 1
        return apiError(404, "NOT_FOUND", "x")
      }),
    )
    await comeBack(router)
    expect(screen.getByLabelText("Title")).toHaveValue(MINE)
    await screen.findByText(/This case is no longer available/)
    // The page asks, then the form once more as it opens; no loop
    expect(loads).toBeLessThanOrEqual(2)
  })

  // Saved: nothing is left to bring back
  it("forgets edits once they are saved", async () => {
    serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    expect(hasDrafts()).toBe(true)
    await user.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText("Saved · v2")
    expect(hasDrafts()).toBe(false)
  })

  // The session ends while a save is on its way, and the save works
  it("forgets edits saved after the page closed", async () => {
    serveAuthor()
    let finish
    const held = new Promise((resolve) => (finish = resolve))
    server.use(
      http.put(apiUrl("/author/cases/:id"), async ({ request }) => {
        const body = await request.json()
        await held
        return HttpResponse.json({ ...DOC, ...body, version: 2 })
      }),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("button", { name: "Save" }))
    act(() => fakeAuth.setSession(null))
    await screen.findByRole("dialog", { name: "Sign in" })
    expect(hasDrafts()).toBe(true)
    finish()
    await waitFor(() => expect(hasDrafts()).toBe(false))
  })

  // No account to come back to, so nothing is kept
  it("forgets edits when the account is deleted", async () => {
    serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    server.use(
      http.get(apiUrl("/author/cases/:id"), () =>
        apiError(401, "ACCOUNT_DELETED", "x"),
      ),
    )
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.authorCase("case-1") }),
    )
    await screen.findByText("This account has been deleted.")
    expect(hasDrafts()).toBe(false)
  })

  // Edits given up on purpose don't return
  it("forgets edits the author chose to leave", async () => {
    serveAuthor()
    const { router } = renderRoute("/author/cases/case-1", signedIn)
    await screen.findByLabelText("Title")
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("link", { name: "← All cases" }))
    await user.click(await screen.findByRole("button", { name: "Leave" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/author"))
    await act(() => router.navigate("/author/cases/case-1"))
    await screen.findByLabelText("Title")
    expect(screen.getByLabelText("Title")).toHaveValue(DOC.title)
  })
})

describe("Case editor: leaving and deleting", () => {
  // Leaving with unsaved changes asks first
  it("guards unsaved changes", async () => {
    serveAuthor()
    const { router } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Title"), "!")
    await user.click(screen.getByRole("link", { name: "← All cases" }))

    const dialog = await screen.findByRole("dialog", {
      name: "Leave without saving?",
    })
    expect(router.state.location.pathname).toBe("/author/cases/case-1")
    await user.click(within(dialog).getByRole("button", { name: "Leave" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/author"))
  })

  // A draft is deleted after confirming
  it("deletes a draft", async () => {
    serveAuthor()
    let deleted = false
    server.use(
      http.delete(apiUrl("/author/cases/:id"), () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const { router } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.click(screen.getByRole("button", { name: "Delete" }))
    const dialog = screen.getByRole("dialog", { name: "Delete this draft?" })
    await user.click(within(dialog).getByRole("button", { name: "Delete" }))
    await waitFor(() => expect(router.state.location.pathname).toBe("/author"))
    expect(deleted).toBe(true)
  })

  // Another org's case (or a missing one) is just "not found"
  it("shows not found", async () => {
    serveAuthor()
    server.use(
      http.get(apiUrl("/author/cases/:id"), () =>
        apiError(404, "NOT_FOUND", "Case not found"),
      ),
    )
    renderRoute("/author/cases/elsewhere", signedIn)
    expect(
      await screen.findByRole("heading", { name: "Not found" }),
    ).toBeInTheDocument()
  })

  it("is accessible", async () => {
    serveAuthor()
    const { container } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Case editor: clinical review (H6)", () => {
  // Staff record the reviewer; the panel then shows it and its due date
  it("records a clinical review", async () => {
    const sent = serveAuthor()
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const panel = screen.getByRole("region", { name: "Clinical review" })
    expect(
      within(panel).getByText(/No clinical review yet/),
    ).toBeInTheDocument()

    await user.type(within(panel).getByLabelText("Reviewer name"), "Dr Ada")
    await user.type(within(panel).getByLabelText("Credentials"), "MRCP")
    const date = within(panel).getByLabelText("Review date")
    await user.clear(date)
    await user.type(date, "2026-11-20")
    await user.click(within(panel).getByRole("button", { name: "Save review" }))

    await waitFor(() =>
      expect(sent.review).toEqual([
        {
          version: 1,
          reviewerName: "Dr Ada",
          reviewerCredentials: "MRCP",
          reviewedOn: "2026-11-20",
        },
      ]),
    )
    expect(await within(panel).findByText("Review saved")).toBeInTheDocument()
    expect(
      within(panel).getByText(/Reviewed by Dr Ada, MRCP/),
    ).toBeInTheDocument()
    expect(
      within(panel).getByText("Reviewed", { selector: "span" }),
    ).toBeInTheDocument()
  })

  // It vouches for the version on screen when the form was started, and
  // never for unsaved changes
  it("records a review only of the version that was read", async () => {
    const sent = serveAuthor()
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    await user.type(screen.getByLabelText("Reviewer name"), "Dr Ada")
    await user.type(screen.getByLabelText("Credentials"), "MRCP")
    act(() =>
      queryClient.setQueryData(keys.authorCase("case-1"), {
        ...DOC,
        version: 3,
        title: "Their title",
      }),
    )
    const title = await screen.findByDisplayValue("Their title")
    const record = screen.getByRole("button", { name: "Save review" })
    await user.click(record)
    await waitFor(() => expect(sent.review[0]?.version).toBe(1))

    await user.type(title, "!")
    expect(record).toBeDisabled()
    screen.getByText("Save your changes to the case first")
  })

  // Re-recording needs no typing, so opening the case is what counts;
  // once refused, a second click covers the version now on screen
  it("won't record a prefilled review of a newer version", async () => {
    const reviewed = {
      ...DOC,
      clinicalReviewerName: "Dr Ada",
      clinicalReviewerCredentials: "MRCP",
    }
    const sent = serveAuthor({ doc: reviewed })
    const { queryClient } = renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    act(() =>
      queryClient.setQueryData(keys.authorCase("case-1"), {
        ...reviewed,
        version: 3,
        title: "Their title",
      }),
    )
    await screen.findByDisplayValue("Their title")
    const record = screen.getByRole("button", { name: "Save review" })
    await user.click(record)
    await screen.findByText("Review saved")
    await user.click(record)
    await waitFor(() =>
      expect(sent.review.map((r) => r.version)).toEqual([1, 3]),
    )
  })

  // A refused review shows the API's message
  it("shows a refused review", async () => {
    serveAuthor()
    server.use(
      http.put(apiUrl("/author/cases/:id/clinical-review"), () =>
        apiError(
          409,
          "REVIEW_BEFORE_EDIT",
          "The case changed after this review; review it again",
        ),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const panel = screen.getByRole("region", { name: "Clinical review" })
    await user.type(within(panel).getByLabelText("Reviewer name"), "Dr Ada")
    await user.type(within(panel).getByLabelText("Credentials"), "MRCP")
    await user.click(within(panel).getByRole("button", { name: "Save review" }))
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "review it again",
    )
  })

  // A review the case has changed since is flagged, with no due date
  it("says when the case changed after its review", async () => {
    serveAuthor({
      doc: {
        ...DOC,
        clinicalReviewerName: "Dr Ada",
        clinicalReviewerCredentials: "MRCP",
        clinicalReviewedOn: "2026-01-10",
        reviewState: "outdated",
        reviewDueOn: "2028-01-10",
      },
    })
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const panel = screen.getByRole("region", { name: "Clinical review" })
    expect(within(panel).getByText("Needs re-review")).toBeInTheDocument()
    expect(
      within(panel).getByText(/it needs reviewing again/),
    ).toBeInTheDocument()
    expect(within(panel).queryByText(/Due again/)).toBeNull()
  })

  // Without permission the panel only reports the stored review
  it("hides the form from those who may not record", async () => {
    serveAuthor({
      doc: {
        ...DOC,
        status: "published",
        canRecordReview: false,
        clinicalReviewerName: "Dr Ada",
        clinicalReviewerCredentials: "MRCP",
        clinicalReviewedOn: "2024-01-10",
        reviewState: "overdue",
        reviewDueOn: "2026-01-10",
      },
    })
    renderRoute("/author/cases/case-1", signedIn)
    await editorReady()
    const panel = screen.getByRole("region", { name: "Clinical review" })
    expect(within(panel).getByText(/Was due by/)).toBeInTheDocument()
    expect(
      within(panel).getByText(/only an admin can change its review/),
    ).toBeInTheDocument()
    expect(
      within(panel).queryByRole("button", { name: "Save review" }),
    ).toBeNull()
  })
})
