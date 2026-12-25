// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the review queue, the case preview and the
//              editor's status history.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, delay, http } from "msw"
import { describe, expect, it } from "vitest"
import { keys } from "../lib/queries.js"
import { hasDrafts } from "../lib/drafts.js"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { DISCIPLINES, profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const ORG = { id: "o1", name: "Northfield University" }

// One row of GET /author/cases
const row = (fields) => ({
  id: "case-1",
  title: "Sudden breathlessness",
  discipline: { slug: "internal-medicine", name: "Internal Medicine" },
  status: "in_review",
  visibility: "org",
  version: 2,
  organization: ORG,
  authorName: "Dr. Hannah Abbott",
  hasAttempts: false,
  updatedAt: "2026-11-03T10:00:00Z",
  needsPublicConsent: false,
  publicConsentAt: null,
  clinicalReviewedOn: null,
  reviewState: "missing",
  reviewDueOn: null,
  ...fields,
})

// GET /author/cases/:id/preview
const PREVIEW = {
  id: "case-1",
  status: "in_review",
  version: 2,
  title: "Sudden breathlessness",
  summary: "Short of breath after surgery.",
  discipline: { slug: "internal-medicine", name: "Internal Medicine" },
  difficulty: "medium",
  visibility: "org",
  needsPublicConsent: false,
  publicConsentAt: null,
  organizationName: "Northfield University",
  clinicalReviewerName: "Dr Ada Reviewer",
  clinicalReviewerCredentials: "MBBS, MRCP",
  clinicalReviewedOn: "2026-11-03",
  reviewState: "current",
  startingMoves: 10,
  hintLimit: 1,
  patientName: "Ada Patient",
  patientAge: 54,
  patientSex: "Female",
  patientOccupation: null,
  history: [{ section: "Presenting complaint", body: "Dyspnoea" }],
  vitals: [{ label: "SpO2", value: "89", unit: "%" }],
  timeline: [],
  actions: [
    {
      id: "a1",
      kind: "investigation",
      label: "CTPA",
      cost: 2,
      resultTitle: "CTPA result",
      resultBody: "Filling defect",
      resultMedicalDetail: null,
    },
    {
      id: "a2",
      kind: "consult",
      label: "Consultant",
      cost: 0,
      resultTitle: "Advice",
      resultBody: "Think about her surgery",
      resultMedicalDetail: null,
    },
  ],
  symptoms: [
    { name: "Chest pain", isKeySymptom: true, revealedBy: null },
    { name: "Clot on scan", isKeySymptom: false, revealedBy: "a1" },
  ],
  correctCategory: { id: "cat", slug: "pe", name: "Pulmonary Embolism" },
}

// The review API for role; rows by status; records status changes
function serveReview({
  role = "org_admin",
  rows = {},
  preview = PREVIEW,
} = {}) {
  servePlayerApi({ profile: profileAs(role, ORG) })
  const lists = { in_review: [row()], published: [], ...rows }
  const moves = []
  server.use(
    http.post(
      apiUrl("/author/cases/:id/public-consent"),
      async ({ request }) => {
        moves.push({ consent: await request.json() })
        return HttpResponse.json({ id: "case-1", status: "in_review" })
      },
    ),
    http.get(apiUrl("/disciplines"), () => HttpResponse.json(DISCIPLINES)),
    http.get(apiUrl("/author/cases"), ({ request }) => {
      const status = new URL(request.url).searchParams.get("status")
      return HttpResponse.json(lists[status] ?? [])
    }),
    http.get(apiUrl("/author/cases/:id/preview"), () =>
      HttpResponse.json(preview),
    ),
    http.post(apiUrl("/author/cases/:id/status"), async ({ request }) => {
      const body = await request.json()
      moves.push(body)
      return HttpResponse.json({ id: "case-1", status: body.to })
    }),
  )
  return moves
}

// Click Approve, then tick the patient-information box and publish;
// Publish stays off until the box is ticked
async function approve() {
  await user.click(screen.getByRole("button", { name: "Approve" }))
  const dialog = screen.getByRole("dialog", { name: /^Publish/ })
  const publish = within(dialog).getByRole("button", { name: "Publish" })
  expect(publish).toBeDisabled()
  await user.click(
    within(dialog).getByLabelText(/no identifiable patient information/),
  )
  await user.click(publish)
}

// Give a refetch that shouldn't happen time to show itself
const settled = () => act(() => delay(100))

describe("Review queue", () => {
  // A case whose author deleted their account says so (S21)
  it("labels cases of deleted authors", async () => {
    serveReview({ rows: { in_review: [row({ authorName: null })] } })
    renderRoute("/review", signedIn)
    expect(
      await screen.findByText(/Internal Medicine · Deleted user/),
    ).toBeInTheDocument()
  })

  // A clinical review the case has outgrown is flagged both in the
  // queue and where it is approved (H6)
  it.each(["/review", "/author/cases/case-1/preview"])(
    "flags an outdated clinical review on %s",
    async (path) => {
      serveReview({
        rows: { in_review: [row({ reviewState: "outdated" })] },
        preview: { ...PREVIEW, reviewState: "outdated" },
      })
      renderRoute(path, signedIn)
      const chip = await screen.findByText("Needs re-review")
      expect(chip.parentElement).toHaveTextContent(
        "Clinical review: Needs re-review",
      )
    },
  )

  // Approving vouches for the content, so the queue only leads to the
  // preview, where the whole case is on screen
  it("approves a case from its preview", async () => {
    const moves = serveReview()
    renderRoute("/review", signedIn)
    const link = await screen.findByRole("link", {
      name: "Sudden breathlessness",
    })
    expect(link).toHaveAttribute("href", "/author/cases/case-1/preview")
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull()
    await user.click(
      screen.getByRole("link", { name: "Review Sudden breathlessness" }),
    )
    await screen.findByText("Filling defect")
    await approve()
    await waitFor(() =>
      expect(moves).toEqual([
        {
          version: 2,
          to: "published",
          note: null,
          attestNoPatientData: true,
        },
      ]),
    )
  })

  // Sending back needs a note, which goes to the author
  it("sends a case back with a note", async () => {
    const moves = serveReview()
    renderRoute("/review", signedIn)
    await user.click(await screen.findByRole("button", { name: "Send back" }))
    const dialog = screen.getByRole("dialog", {
      name: "Send back “Sudden breathlessness”",
    })
    const send = within(dialog).getByRole("button", { name: "Send back" })
    expect(send).toBeDisabled()
    await user.type(
      within(dialog).getByLabelText("What should the author change?"),
      "  Add the ECG result ",
    )
    await user.click(send)
    await waitFor(() =>
      expect(moves).toEqual([
        {
          version: 2,
          to: "draft",
          note: "Add the ECG result",
          attestNoPatientData: false,
        },
      ]),
    )
  })

  // The session ends under a half-written note
  it("brings back an unsent note after signing in again", async () => {
    const moves = serveReview()
    const { router } = renderRoute("/review", signedIn)
    await user.click(await screen.findByRole("button", { name: "Send back" }))
    const label = "What should the author change?"
    await user.type(screen.getByLabelText(label), "Add the ECG")
    act(() => fakeAuth.setSession(null))
    await screen.findByText(/Your unsaved changes are kept in this tab/)
    await act(async () => {
      fakeAuth.setSession(makeSession())
      await router.navigate("/review")
    })
    await user.click(await screen.findByRole("button", { name: "Send back" }))
    expect(screen.getByLabelText(label)).toHaveValue("Add the ECG")
    const dialog = within(screen.getByRole("dialog"))
    await user.click(dialog.getByRole("button", { name: "Send back" }))
    await waitFor(() => expect(hasDrafts()).toBe(false))
    expect(moves).toHaveLength(1)
  })

  // A failed send keeps the note, even after closing the dialog;
  // a later one that works forgets it
  it("keeps the note until sending it back works", async () => {
    const moves = serveReview()
    server.use(
      http.post(
        apiUrl("/author/cases/:id/status"),
        () =>
          HttpResponse.json(
            { error: { code: "INTERNAL", message: "Broken" } },
            { status: 500 },
          ),
        { once: true },
      ),
    )
    renderRoute("/review", signedIn)
    const open = await screen.findByRole("button", { name: "Send back" })
    await user.click(open)
    const label = "What should the author change?"
    await user.type(screen.getByLabelText(label), "Add the ECG")
    const dialog = within(screen.getByRole("dialog"))
    await user.click(dialog.getByRole("button", { name: "Send back" }))
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    )
    expect(screen.getAllByRole("alert")).toHaveLength(1)
    expect(screen.getByLabelText(label)).toHaveValue("Add the ECG")

    // "Close" is also the name of the × button, which does the same
    await user.click(dialog.getAllByRole("button", { name: "Close" })[1])
    expect(screen.queryByRole("dialog")).toBeNull()
    await user.click(open)
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.getByLabelText(label)).toHaveValue("Add the ECG")
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Send back",
      }),
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(moves.map((move) => move.note)).toEqual(["Add the ECG"])
    expect(hasDrafts()).toBe(false)
  })

  // Closing doesn't stop a send; the note goes only if it works
  it.each([
    [200, false],
    [500, true],
  ])("closes while sending (%i keeps the note: %s)", async (status, kept) => {
    serveReview()
    let reply
    const held = new Promise((resolve) => (reply = resolve))
    server.use(
      http.post(apiUrl("/author/cases/:id/status"), async () => {
        await held
        const body =
          status === 200
            ? { id: "case-1", status: "draft" }
            : { error: { code: "INTERNAL", message: "Broken" } }
        return HttpResponse.json(body, { status })
      }),
    )
    renderRoute("/review", signedIn)
    const open = await screen.findByRole("button", { name: "Send back" })
    await user.click(open)
    const dialog = within(screen.getByRole("dialog"))
    await user.type(dialog.getByRole("textbox"), "Add the ECG")
    await user.click(dialog.getByRole("button", { name: "Send back" }))
    await dialog.findByRole("button", { name: "Sending…" })
    await user.click(dialog.getAllByRole("button", { name: "Close" })[1])
    expect(open).toHaveAttribute("aria-disabled", "true")
    await user.click(open)
    expect(screen.queryByRole("dialog")).toBeNull()

    reply()
    await waitFor(() => expect(open).toHaveAttribute("aria-disabled", "false"))
    await waitFor(() => expect(hasDrafts()).toBe(kept))
    expect(screen.queryAllByRole("alert")).toHaveLength(kept ? 1 : 0)
  })

  it("forgets a cancelled note", async () => {
    serveReview()
    renderRoute("/review", signedIn)
    const open = await screen.findByRole("button", { name: "Send back" })
    await user.click(open)
    const label = "What should the author change?"
    await user.type(screen.getByLabelText(label), "Add the ECG")
    expect(hasDrafts()).toBe(true)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(hasDrafts()).toBe(false)
    await user.click(open)
    expect(screen.getByLabelText(label)).toHaveValue("")
  })

  // A university's public case, waiting for (or with) its approval
  const PUBLIC = { visibility: "public", needsPublicConsent: true }
  const CONSENTED = { ...PUBLIC, publicConsentAt: "2026-11-28T10:00:00Z" }

  // The org admin approves sharing after ticking the licence (H4);
  // they never publish to the public library themselves
  it("lets the org admin approve a public case for sharing", async () => {
    const moves = serveReview({
      rows: { in_review: [row(PUBLIC)] },
      preview: { ...PREVIEW, ...PUBLIC },
    })
    renderRoute("/review", signedIn)
    const review = await screen.findByRole("link", { name: /^Review Sudden/ })
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull()
    await user.click(review)
    const share = await screen.findByRole("button", {
      name: "Approve for public library",
    })
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    await user.click(share)
    const dialog = screen.getByRole("dialog", {
      name: "Share “Sudden breathlessness” publicly?",
    })
    const confirm = within(dialog).getByRole("button", { name: "Approve" })
    expect(confirm).toBeDisabled()
    await user.click(within(dialog).getByLabelText(/content licence/))
    await user.click(confirm)
    await waitFor(() =>
      expect(moves).toEqual([{ consent: { version: 2, agreeLicence: true } }]),
    )
  })

  // Once approved, the org admin is told an internal admin publishes
  it("leaves approved public cases to internal admins", async () => {
    serveReview({ rows: { in_review: [row(CONSENTED)] } })
    renderRoute("/review", signedIn)
    expect(
      await screen.findByText(
        "Approved for public: an internal admin publishes it",
      ),
    ).toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /^Review Sudden/ })).toBeNull()
  })

  // An internal admin waits for the university, then publishes
  it.each([
    [PUBLIC, false],
    [CONSENTED, true],
  ])("lets an internal admin publish once approved", async (fields, can) => {
    serveReview({ role: "admin", rows: { in_review: [row(fields)] } })
    renderRoute("/review", signedIn)
    await screen.findByRole("button", { name: "Send back" })
    const review = screen.queryByRole("link", { name: /^Review Sudden/ })
    expect(review !== null).toBe(can)
    expect(
      screen.queryByText("Waiting for the university to approve sharing") !==
        null,
    ).toBe(!can)
  })

  // Our own team's public cases need no university approval
  it("lets an internal admin publish an internal public case", async () => {
    serveReview({
      role: "admin",
      rows: { in_review: [row({ visibility: "public" })] },
    })
    renderRoute("/review", signedIn)
    expect(
      await screen.findByRole("link", { name: /^Review Sudden/ }),
    ).toBeInTheDocument()
  })

  // Published cases can be unpublished after confirming
  it("unpublishes a case", async () => {
    const moves = serveReview({
      rows: { in_review: [], published: [row({ status: "published" })] },
    })
    renderRoute("/review", signedIn)
    expect(
      await screen.findByText("Nothing to review right now."),
    ).toBeInTheDocument()
    await user.click(await screen.findByRole("button", { name: "Unpublish" }))
    const dialog = screen.getByRole("dialog", {
      name: "Unpublish “Sudden breathlessness”?",
    })
    await user.click(within(dialog).getByRole("button", { name: "Unpublish" }))
    await waitFor(() =>
      expect(moves).toEqual([
        {
          version: 2,
          to: "draft",
          note: null,
          attestNoPatientData: false,
        },
      ]),
    )
  })

  // A refusal from the server is shown on the row
  it("reports a refused move", async () => {
    serveReview()
    server.use(
      http.post(apiUrl("/author/cases/:id/status"), () =>
        HttpResponse.json(
          {
            error: {
              code: "CASE_NOT_READY",
              message: "2 problems in this case",
              problems: [],
            },
          },
          { status: 422 },
        ),
      ),
    )
    renderRoute("/author/cases/case-1/preview", signedIn)
    await screen.findByRole("button", { name: "Approve" })
    await approve()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "2 problems in this case",
    )
  })

  // The case went back to draft meanwhile: keep its row, since losing
  // it along with the message would look like success
  it("keeps the row when the case has changed", async () => {
    serveReview()
    renderRoute("/review", signedIn)
    await user.click(await screen.findByRole("button", { name: "Send back" }))
    let sends = 0
    server.use(
      http.get(apiUrl("/author/cases"), () => HttpResponse.json([])),
      http.post(apiUrl("/author/cases/:id/status"), () => {
        sends += 1
        return HttpResponse.json(
          { error: { code: "EDIT_CONFLICT", message: "It has changed" } },
          { status: 409 },
        )
      }),
    )
    const dialog = screen.getByRole("dialog", { name: /^Send back/ })
    await user.type(within(dialog).getByRole("textbox"), "Fix it")
    await user.click(within(dialog).getByRole("button", { name: "Send back" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("It has changed")
    // Sending the same old version again could never work
    await user.click(within(dialog).getByRole("button", { name: "Send back" }))
    await settled()
    expect(sends).toBe(1)
    expect(
      screen.getByRole("link", { name: "Sudden breathlessness" }),
    ).toBeInTheDocument()
  })

  it("is accessible", async () => {
    serveReview({
      rows: { published: [row({ id: "case-2", status: "published" })] },
    })
    const { container } = renderRoute("/review", signedIn)
    await screen.findAllByRole("link", { name: "Sudden breathlessness" })
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Case preview", () => {
  // Every result, the answer, and how the case plays
  it("shows everything a reviewer needs", async () => {
    serveReview()
    renderRoute("/author/cases/case-1/preview", signedIn)
    expect(
      await screen.findByText("Preview — not playable"),
    ).toBeInTheDocument()
    expect(screen.getByText("Pulmonary Embolism")).toBeInTheDocument()
    // The same disclaimer strip players see (S22)
    expect(
      screen.getByText(/Educational simulation, not medical advice/),
    ).toBeInTheDocument()
    expect(screen.getByText("Filling defect")).toBeInTheDocument()
    expect(screen.getByText("Think about her surgery")).toBeInTheDocument()
    // The credit line players will see (H6)
    expect(
      screen.getByText(
        new RegExp(
          "^Written by Northfield University · Clinically reviewed by " +
            "Dr Ada Reviewer, MBBS, MRCP on ",
        ),
      ),
    ).toBeInTheDocument()
    const plays = screen.getByRole("complementary", { name: "How it plays" })
    expect(plays).toHaveTextContent("CTPA2 moves")
    expect(plays).toHaveTextContent("Clot on scanRevealed by CTPA")
    expect(plays).toHaveTextContent("Chest pain (key)Known from the start")
    // No notes panel: nothing is being played
    expect(screen.queryByText(/Your notes/)).toBeNull()
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument()
  })

  // Saved again since the preview opened: refused, then the newer
  // version loads and can be approved after a fresh tick
  it("approves only the version on screen", async () => {
    const moves = serveReview()
    renderRoute("/author/cases/case-1/preview", signedIn)
    await screen.findByText("Filling defect")
    server.use(
      http.post(
        apiUrl("/author/cases/:id/status"),
        async ({ request }) => {
          moves.push(await request.json())
          return HttpResponse.json(
            { error: { code: "EDIT_CONFLICT", message: "It has changed" } },
            { status: 409 },
          )
        },
        { once: true },
      ),
      http.get(apiUrl("/author/cases/:id/preview"), () =>
        HttpResponse.json({ ...PREVIEW, version: 3, summary: "Newer text" }),
      ),
    )
    await approve()
    expect(await screen.findByText("Newer text")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("It has changed")
    await approve()
    await waitFor(() => expect(moves.map((m) => m.version)).toEqual([2, 3]))
  })

  // A newer version loading behind the open dialog isn't what the
  // reviewer read, so the approval still names the older one
  it("approves the version the dialog was opened on", async () => {
    const moves = serveReview()
    const { queryClient } = renderRoute(
      "/author/cases/case-1/preview",
      signedIn,
    )
    await user.click(await screen.findByRole("button", { name: "Approve" }))
    const dialog = screen.getByRole("dialog", { name: /^Publish/ })
    act(() =>
      queryClient.setQueryData(keys.casePreview("case-1"), {
        ...PREVIEW,
        version: 3,
        summary: "Newer text",
      }),
    )
    await screen.findByText("Newer text")
    await user.click(within(dialog).getByRole("checkbox"))
    await user.click(within(dialog).getByRole("button", { name: "Publish" }))
    await waitFor(() => expect(moves[0]?.version).toBe(2))
  })

  // Authors see the preview but no review buttons
  it("has no review buttons for authors", async () => {
    serveReview({ role: "author" })
    renderRoute("/author/cases/case-1/preview", signedIn)
    await screen.findByText("Preview — not playable")
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Send back" })).toBeNull()
  })

  it("is accessible", async () => {
    serveReview()
    const { container } = renderRoute("/author/cases/case-1/preview", signedIn)
    await screen.findByText("Preview — not playable")
    expect(await a11yViolations(container)).toEqual([])
  })
})

describe("Status history", () => {
  // Opening the panel loads who moved the case, and the note
  it("shows the history with notes", async () => {
    servePlayerApi({ profile: profileAs("author", ORG) })
    server.use(
      http.get(apiUrl("/disciplines"), () => HttpResponse.json(DISCIPLINES)),
      http.get(apiUrl("/hypothesis-categories"), () => HttpResponse.json([])),
      http.get(apiUrl("/author/cases/:id"), () =>
        HttpResponse.json({
          ...PREVIEW,
          status: "draft",
          version: 3,
          organization: ORG,
          hasAttempts: false,
          updatedAt: "2026-11-03T10:00:00Z",
          nextStatuses: ["in_review"],
          reviewState: "current",
          reviewDueOn: "2028-11-03",
          canRecordReview: true,
          disciplineId: "d1",
          correctCategoryId: null,
          history: [{ id: "h1", section: "Complaint", body: "Dyspnoea" }],
          vitals: [],
          timeline: [],
          actions: [],
          symptoms: [],
        }),
      ),
      http.get(apiUrl("/author/cases/:id/history"), () =>
        HttpResponse.json([
          {
            fromStatus: "draft",
            toStatus: "in_review",
            changedByName: "Dr. Hannah Abbott",
            changedAt: "2026-11-03T09:00:00Z",
            note: null,
          },
          {
            fromStatus: "in_review",
            toStatus: "draft",
            changedByName: "Prof. Ruth Okafor",
            changedAt: "2026-11-03T09:30:00Z",
            note: "Add the ECG result",
          },
        ]),
      ),
    )
    renderRoute("/author/cases/case-1", signedIn)
    await user.click(await screen.findByText("Status history"))
    const note = await screen.findByText("Add the ECG result")
    const latest = note.closest("li")
    expect(latest).toHaveTextContent("Prof. Ruth Okafor")
    expect(latest).toHaveTextContent("In review → Draft")
    expect(latest).toHaveTextContent("Add the ECG result")
    expect(screen.getByRole("link", { name: "Preview" })).toHaveAttribute(
      "href",
      "/author/cases/case-1/preview",
    )
  })
})
