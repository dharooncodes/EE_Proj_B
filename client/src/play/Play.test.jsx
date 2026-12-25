// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the play view — panels, spending moves,
//              hints, diagnosis, retry, reveal, notes and failures.

import { act, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, delay, http } from "msw"
import { describe, expect, it } from "vitest"
import { NO_PHI_NOTES } from "../components/NoPhiReminder.jsx"
import { keys } from "../lib/queries.js"
import { makeSession } from "../test/fakeAuth.js"
import {
  BLOODS,
  CATEGORIES,
  CONSULT,
  MRI,
  servePlay,
  sessionView,
  taken,
} from "../test/playFixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const user = userEvent.setup()

// Open the play view for session s1, signed in
async function openPlay(session = sessionView()) {
  servePlay(session)
  const view = renderRoute(`/play/${session.id}`, {
    session: makeSession(),
  })
  await screen.findByRole("heading", { name: BRIEFING_TITLE })
  return view
}
const BRIEFING_TITLE = "The Man Who Couldn't Stop Coughing"

// Record POST bodies sent to path, answering with respond(body)
function capturePost(path, respond, status = 201) {
  const bodies = []
  server.use(
    http.post(apiUrl(path), async ({ request }) => {
      const text = await request.text()
      const body = text ? JSON.parse(text) : null
      bodies.push(body)
      return HttpResponse.json(respond(body), { status })
    }),
  )
  return bodies
}

// The moves counter in the case header, e.g. "9 of 10 moves left"
const movesBadge = () => screen.getByText(/moves left/).closest("p")

describe("layout", () => {
  // Actions left, evidence centre, patient file right (the mockup)
  it("lays out the three panels", async () => {
    await openPlay()
    const actions = screen.getByRole("complementary", { name: "Actions" })
    within(actions).getByRole("button", { name: /Review blood results/ })

    const file = screen.getByRole("complementary", { name: "Patient file" })
    within(file).getByText("George Hargreaves")
    within(file).getByText("67 · Male · Retired teacher")
    within(file).getByText("Dry cough.")
    within(file).getByText("Admitted.")

    expect(movesBadge()).toHaveTextContent("10 of 10 moves left")
    screen.getByRole("link", { name: "Save & Exit" })
    // Every investigation starts as a locked card
    expect(screen.getAllByText("Not yet reviewed")).toHaveLength(2)
    expect(screen.getByText("Cough").closest("li")).toHaveTextContent(
      "Cough (key symptom)",
    )
  })

  // The not-medical-advice strip, with the full text one click away
  it("shows the disclaimer strip on the case", async () => {
    await openPlay()
    screen.getByText(/Educational simulation, not medical advice/)
    await user.click(
      screen.getByRole("button", { name: "Read full disclaimer" }),
    )
    const dialog = screen.getByRole("dialog", { name: "Disclaimer" })
    within(dialog).getByText(/Nothing here is medical advice/)
  })

  it("is accessible", async () => {
    const { container } = await openPlay()
    expect(await a11yViolations(container)).toEqual([])
  })

  // A session the player cannot see is "not found"
  it("handles a missing attempt", async () => {
    servePlay()
    server.use(
      http.get(apiUrl("/sessions/nope"), () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Session not found" } },
          { status: 404 },
        ),
      ),
    )
    renderRoute("/play/nope", { session: makeSession() })
    await screen.findByText(/This attempt doesn't exist/)
  })
})

describe("phone sections", () => {
  // Pressed state of a section tab
  const tab = (name) =>
    within(screen.getByRole("group", { name: "Case sections" })).getByRole(
      "button",
      { name: new RegExp(`^${name}`) },
    )

  // A fresh attempt opens on the brief; tabs switch section
  it("switches between brief, evidence and actions", async () => {
    await openPlay()
    expect(tab("Brief")).toHaveAttribute("aria-pressed", "true")
    expect(tab("Evidence")).toHaveTextContent("Evidence · 0")

    await user.click(tab("Actions"))
    expect(tab("Actions")).toHaveAttribute("aria-pressed", "true")
    expect(tab("Brief")).toHaveAttribute("aria-pressed", "false")
  })

  // Give your verdict jumps to the Evidence tab, where the form is
  it("jumps to the verdict", async () => {
    await openPlay()
    await user.click(screen.getByRole("button", { name: "Give your verdict" }))
    expect(tab("Evidence")).toHaveAttribute("aria-pressed", "true")
    expect(
      screen.queryByRole("button", { name: "Give your verdict" }),
    ).toBeNull()
  })
})

describe("investigating", () => {
  // The server's session replaces ours: moves and the new result
  it("spends a move and shows the result", async () => {
    await openPlay()
    const posts = capturePost("/sessions/s1/actions", () =>
      sessionView({ movesRemaining: 9, actions: [taken(BLOODS)] }),
    )
    await user.click(
      screen.getByRole("button", { name: /Review blood results/ }),
    )
    expect(posts).toEqual([{ actionId: BLOODS.id }])
    await screen.findByText("Review blood results result")
    expect(movesBadge()).toHaveTextContent("9 of 10 moves left")
    screen.getByText("Review blood results: added to your evidence")
    // One fewer locked card, and the action is marked used
    expect(screen.getAllByText("Not yet reviewed")).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: /Review blood results/ }),
    ).toBeDisabled()

    await user.click(
      screen.getByRole("button", { name: "+ show medical detail" }),
    )
    screen.getByText("Hyperkalaemia")
  })

  // Two-move actions ask first; cancelling sends nothing
  it("confirms costly actions", async () => {
    await openPlay()
    const posts = capturePost("/sessions/s1/actions", () => sessionView())
    await user.click(screen.getByRole("button", { name: /MRI/ }))
    const dialog = screen.getByRole("dialog", { name: "Spend moves?" })
    within(dialog).getByText(/costs 2 moves/)
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
    expect(posts).toEqual([])

    await user.click(screen.getByRole("button", { name: /MRI/ }))
    await user.click(screen.getByRole("button", { name: "Investigate" }))
    await waitFor(() => expect(posts).toEqual([{ actionId: MRI.id }]))
  })

  // Actions the player can't afford are disabled
  it("disables unaffordable actions", async () => {
    await openPlay(sessionView({ movesRemaining: 1 }))
    expect(screen.getByRole("button", { name: /MRI/ })).toBeDisabled()
    expect(
      screen.getByRole("button", { name: /Review blood results/ }),
    ).toBeEnabled()
  })

  // A refusal shows the server's reason and reloads the session
  it("reports a refused move", async () => {
    await openPlay()
    let reloads = 0
    server.use(
      http.post(apiUrl("/sessions/s1/actions"), () =>
        HttpResponse.json(
          {
            error: {
              code: "NOT_ENOUGH_MOVES",
              message: "Not enough moves left",
            },
          },
          { status: 409 },
        ),
      ),
      http.get(apiUrl("/sessions/s1"), () => {
        reloads += 1
        return HttpResponse.json(sessionView())
      }),
    )
    await user.click(
      screen.getByRole("button", { name: /Review blood results/ }),
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Not enough moves left",
    )
    await waitFor(() => expect(reloads).toBeGreaterThan(0))
  })

  // An error goes once a different kind of action works
  it("clears an old error after a later success", async () => {
    await openPlay()
    capturePost("/sessions/s1/actions", () => ({}), 500)
    await user.click(
      screen.getByRole("button", { name: /Review blood results/ }),
    )
    await screen.findByRole("alert")
    capturePost("/sessions/s1/submission", () => ({
      session: sessionView({
        status: "submitted",
        submission: {
          hypothesisCategoryId: "h1",
          confidence: "certain",
          isCorrect: true,
          score: 1080,
          submittedAt: "2026-10-30T10:20:00Z",
        },
        correctCategory: CATEGORIES[0],
      }),
    }))
    server.use(
      http.get(apiUrl("/me/stats"), () => HttpResponse.json({})),
      http.get(apiUrl("/sessions"), () => HttpResponse.json([])),
    )
    await user.click(
      screen.getByRole("radio", { name: "Adverse Drug Reaction" }),
    )
    await user.click(screen.getByRole("radio", { name: "Certain" }))
    await user.click(screen.getByRole("button", { name: "Submit verdict" }))
    await user.click(screen.getByRole("button", { name: "Submit" }))
    await screen.findByRole("heading", { name: "Correct diagnosis" })
    expect(screen.queryByRole("alert")).toBeNull()
  })

  // A verdict on its way blocks other moves, so if it fails, its error
  // is the one on screen
  it("allows one move at a time", async () => {
    await openPlay()
    let reply
    const held = new Promise((resolve) => (reply = resolve))
    server.use(
      http.post(apiUrl("/sessions/s1/submission"), async () => {
        await held
        return HttpResponse.json({}, { status: 500 })
      }),
    )
    await user.click(
      screen.getByRole("radio", { name: "Adverse Drug Reaction" }),
    )
    await user.click(screen.getByRole("radio", { name: "Certain" }))
    await user.click(screen.getByRole("button", { name: "Submit verdict" }))
    await user.click(screen.getByRole("button", { name: "Submit" }))
    const bloods = screen.getByRole("button", { name: /Review blood results/ })
    await waitFor(() => expect(bloods).toBeDisabled())
    reply()
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong",
    )
    expect(bloods).toBeEnabled()
  })

  // The consultant is a free hint, used once
  it("uses a free hint", async () => {
    await openPlay()
    const posts = capturePost("/sessions/s1/actions", () =>
      sessionView({ hintsUsed: 1, actions: [taken(CONSULT)] }),
    )
    const consult = screen.getByRole("button", {
      name: /1 free hint remaining/,
    })
    await user.click(consult)
    expect(posts).toEqual([{ actionId: CONSULT.id }])
    // The advice pops up, and can be dismissed
    await screen.findByText(/— senior consultant/)
    await user.click(screen.getByRole("button", { name: "dismiss ↓" }))
    expect(screen.queryByText(/— senior consultant/)).toBeNull()
    expect(
      screen.getByRole("button", { name: /Dr. Nadia Chen/ }),
    ).toBeDisabled()
  })
})

describe("diagnosis", () => {
  // Pick a category and confidence, confirm, then see the result
  it("submits and shows a correct result", async () => {
    await openPlay()
    // Submit from another tab; the result must still be shown
    const tabs = screen.getByRole("group", { name: "Case sections" })
    await user.click(within(tabs).getByRole("button", { name: "Actions" }))
    const posts = capturePost("/sessions/s1/submission", () => ({
      isCorrect: true,
      score: 1080,
      session: sessionView({
        status: "submitted",
        submission: {
          hypothesisCategoryId: "h1",
          confidence: "certain",
          isCorrect: true,
          score: 1080,
          submittedAt: "2026-10-30T10:20:00Z",
        },
        correctCategory: CATEGORIES[0],
      }),
    }))
    server.use(
      http.get(apiUrl("/me/stats"), () => HttpResponse.json({})),
      http.get(apiUrl("/sessions"), () => HttpResponse.json([])),
    )

    const submitButton = screen.getByRole("button", {
      name: "Submit verdict",
    })
    expect(submitButton).toBeDisabled() // nothing chosen yet
    await user.click(
      screen.getByRole("radio", { name: "Adverse Drug Reaction" }),
    )
    await user.click(screen.getByRole("radio", { name: "Certain" }))
    await user.click(submitButton)
    const dialog = screen.getByRole("dialog", { name: "Submit diagnosis?" })
    within(dialog).getByText(/Adverse Drug Reaction, certain/)
    await user.click(within(dialog).getByRole("button", { name: "Submit" }))

    expect(posts).toEqual([
      { hypothesisCategoryId: "h1", confidence: "certain" },
    ])
    const result = await screen.findByRole("heading", {
      name: "Correct diagnosis",
    })
    await waitFor(() => expect(result).toHaveFocus())
    expect(
      within(tabs).getByRole("button", { name: /^Evidence/ }),
    ).toHaveAttribute("aria-pressed", "true")
    screen.getByText("You scored 1080 points.")
    screen.getByRole("link", { name: "Back to cases" })
    // The form is gone once the attempt has ended
    expect(screen.queryByRole("button", { name: "Submit verdict" })).toBeNull()
  })

  // A miss offers a retry, which opens the next attempt
  it("retries after a miss", async () => {
    const { router } = await openPlay(
      sessionView({
        status: "submitted",
        submission: {
          hypothesisCategoryId: "h2",
          confidence: "unsure",
          isCorrect: false,
          score: 0,
          submittedAt: "2026-10-30T10:20:00Z",
        },
        canRetry: true,
        canReveal: true,
      }),
    )
    screen.getByText("Infection isn't the cause. No points this time.")
    const posts = capturePost("/sessions", () => ({ id: "s2" }))
    server.use(http.get(apiUrl("/sessions"), () => HttpResponse.json([])))
    servePlay(sessionView({ id: "s2", attempt: 2 }))
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(posts).toEqual([{ caseId: "c1" }])
    await waitFor(() => expect(router.state.location.pathname).toBe("/play/s2"))
  })

  // A practice run says it scored nothing and offers another replay
  it("shows a practice result and replays", async () => {
    const { router } = await openPlay(
      sessionView({
        isPractice: true,
        attempt: 2,
        status: "submitted",
        submission: {
          hypothesisCategoryId: "h1",
          confidence: "unsure",
          isCorrect: true,
          score: 0,
          submittedAt: "2026-10-30T10:20:00Z",
        },
        canPractice: true,
      }),
    )
    screen.getByText(/Practice 2 \(no points\)/)
    screen.getByText("Practice run, so no points: your score is unchanged.")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    const posts = capturePost("/sessions", () => ({ id: "p3" }))
    server.use(http.get(apiUrl("/sessions"), () => HttpResponse.json([])))
    servePlay(sessionView({ id: "p3", attempt: 3, isPractice: true }))
    await user.click(screen.getByRole("button", { name: /Replay/ }))
    expect(posts).toEqual([{ caseId: "c1", practice: true }])
    await waitFor(() => expect(router.state.location.pathname).toBe("/play/p3"))
  })

  // Revealing asks first, then shows the answer
  it("reveals the answer", async () => {
    await openPlay(
      sessionView({
        status: "submitted",
        submission: {
          hypothesisCategoryId: "h2",
          confidence: "unsure",
          isCorrect: false,
          score: 0,
          submittedAt: "2026-10-30T10:20:00Z",
        },
        canReveal: true,
      }),
    )
    const posts = capturePost(
      "/sessions/s1/reveal",
      () =>
        sessionView({
          status: "submitted",
          revealedAt: "2026-10-30T10:25:00Z",
          correctCategory: CATEGORIES[0],
        }),
      200,
    )
    server.use(
      http.get(apiUrl("/me/stats"), () => HttpResponse.json({})),
      http.get(apiUrl("/sessions"), () => HttpResponse.json([])),
    )
    await user.click(screen.getByRole("button", { name: "Reveal answer" }))
    await user.click(screen.getByRole("button", { name: "Reveal" }))
    expect(posts).toEqual([null])
    await screen.findByRole("heading", { name: "Answer revealed" })
    screen.getByText("Adverse Drug Reaction")
  })
})

describe("notes", () => {
  // Shown at once, then replaced by the saved note
  it("adds a note", async () => {
    await openPlay()
    capturePost("/sessions/s1/notes", (body) => ({
      id: "n1",
      body: body.body,
      createdAt: "2026-10-30T10:10:00Z",
      updatedAt: null,
    }))
    await user.type(screen.getByLabelText("New note"), "Check the drugs")
    await user.click(screen.getByRole("button", { name: "Add note" }))
    await screen.findByText("Check the drugs")
    expect(screen.getByLabelText("New note")).toHaveValue("")
    screen.getByRole("heading", { name: "Your notes (1)" })
  })

  // H11: the note box describes itself with the no-PHI reminder
  it("reminds players not to add real patient details", async () => {
    const view = await openPlay()
    expect(screen.getByLabelText("New note")).toHaveAccessibleDescription(
      NO_PHI_NOTES,
    )
    const note = {
      id: "n1",
      body: "Check the drugs",
      createdAt: "2026-10-30T10:10:00Z",
      updatedAt: null,
    }
    view.unmount()
    await openPlay(sessionView({ notes: [note] }))
    await user.click(screen.getByRole("button", { name: "Edit" }))
    expect(screen.getByLabelText("Edit note")).toHaveAccessibleDescription(
      NO_PHI_NOTES,
    )
  })

  // A failed save rolls back but keeps the text to try again
  it("keeps the text when saving fails", async () => {
    await openPlay()
    server.use(
      http.post(apiUrl("/sessions/s1/notes"), () =>
        HttpResponse.json(
          { error: { code: "INTERNAL", message: "x" } },
          { status: 500 },
        ),
      ),
    )
    await user.type(screen.getByLabelText("New note"), "Check the drugs")
    await user.click(screen.getByRole("button", { name: "Add note" }))
    await screen.findByText(/Could not save your note/)
    expect(screen.getByLabelText("New note")).toHaveValue("Check the drugs")
    screen.getByRole("heading", { name: "Your notes (0)" })
  })

  // The server's note cap explains itself instead of "try again"
  it("shows the note limit message", async () => {
    await openPlay()
    const message = "A session can hold up to 100 notes."
    server.use(
      http.post(apiUrl("/sessions/s1/notes"), () =>
        HttpResponse.json(
          { error: { code: "NOTE_LIMIT", message } },
          { status: 409 },
        ),
      ),
    )
    await user.type(screen.getByLabelText("New note"), "One more")
    await user.click(screen.getByRole("button", { name: "Add note" }))
    await screen.findByText(message)
    expect(screen.queryByText(/Could not save your note/)).toBeNull()
  })
})

describe("review fixes", () => {
  const missed = {
    status: "submitted",
    submission: {
      hypothesisCategoryId: "h2",
      confidence: "unsure",
      isCorrect: false,
      score: 0,
      submittedAt: "2026-10-30T10:20:00Z",
    },
  }

  // A case hidden since the attempt still shows how it ended
  it("shows the outcome when the case is now hidden", async () => {
    servePlay(sessionView({ ...missed, canRetry: true }))
    server.use(
      http.get(apiUrl("/cases/c1"), () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Case not found" } },
          { status: 404 },
        ),
      ),
    )
    renderRoute("/play/s1", { session: makeSession() })
    await screen.findByRole("heading", { name: "Case no longer available" })
    screen.getByRole("heading", { name: "Not quite" })
    screen.getByText(/Educational simulation, not medical advice/)
    // Nothing more can be played on a hidden case
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  // A failed load of the answer options says so, with a retry
  it("reports a categories failure", async () => {
    servePlay()
    server.use(
      http.get(apiUrl("/hypothesis-categories"), () =>
        HttpResponse.json(
          { error: { code: "FORBIDDEN", message: "x" } },
          { status: 403 },
        ),
      ),
    )
    renderRoute("/play/s1", { session: makeSession() })
    await screen.findByText("Could not load the answer options.")
    screen.getByRole("button", { name: "Try again" })
  })

  // A failed refetch must not wipe a half-typed note or verdict
  it("keeps typed text when a refetch fails", async () => {
    const { queryClient } = await openPlay()
    await user.type(screen.getByLabelText("New note"), "Check the")
    await user.click(screen.getByRole("radio", { name: CATEGORIES[0].name }))
    server.use(
      http.get(apiUrl("/sessions/s1"), () =>
        HttpResponse.json(
          { error: { code: "FORBIDDEN", message: "x" } },
          { status: 403 },
        ),
      ),
    )
    await act(() =>
      queryClient.refetchQueries({ queryKey: keys.session("s1") }),
    )
    expect(queryClient.getQueryState(keys.session("s1")).status).toBe("error")
    expect(screen.getByLabelText("New note")).toHaveValue("Check the")
    expect(
      screen.getByRole("radio", { name: CATEGORIES[0].name }),
    ).toBeChecked()
  })

  // A failed note only rolls back notes, not a move made meanwhile
  it("keeps a move made while a note was failing", async () => {
    await openPlay()
    server.use(
      http.post(apiUrl("/sessions/s1/notes"), async () => {
        await delay(300)
        return HttpResponse.json(
          { error: { code: "INTERNAL", message: "x" } },
          { status: 500 },
        )
      }),
    )
    capturePost("/sessions/s1/actions", () =>
      sessionView({ movesRemaining: 9, actions: [taken(BLOODS)] }),
    )
    await user.type(screen.getByLabelText("New note"), "Hmm")
    await user.click(screen.getByRole("button", { name: "Add note" }))
    await user.click(
      screen.getByRole("button", { name: /Review blood results/ }),
    )
    await screen.findByText("Review blood results result")

    await screen.findByText(/Could not save your note/)
    screen.getByText("Review blood results result")
    expect(movesBadge()).toHaveTextContent("9 of 10 moves left")
  })

  // An error from one attempt is gone on the next attempt
  it("starts a retry without the old error", async () => {
    await openPlay(sessionView({ ...missed, canRetry: true, canReveal: true }))
    server.use(
      http.post(apiUrl("/sessions/s1/reveal"), () =>
        HttpResponse.json(
          { error: { code: "NOT_LATEST_ATTEMPT", message: "Old try" } },
          { status: 409 },
        ),
      ),
      http.get(apiUrl("/sessions/s2"), () =>
        HttpResponse.json(sessionView({ id: "s2", attempt: 2 })),
      ),
      http.get(apiUrl("/sessions"), () => HttpResponse.json([])),
    )
    await user.click(screen.getByRole("button", { name: "Reveal answer" }))
    await user.click(screen.getByRole("button", { name: "Reveal" }))
    await screen.findByText("Old try")

    capturePost("/sessions", () => ({ id: "s2" }))
    await user.click(screen.getByRole("button", { name: "Try again" }))
    await screen.findByText(/Attempt 2/)
    expect(screen.queryByText("Old try")).toBeNull()
  })
})
