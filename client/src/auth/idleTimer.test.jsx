// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the idle sign-out — the warning, staying
//              signed in, sharing activity between tabs, and the work
//              kept over it.

import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { recordActivity } from "../lib/activity.js"
import { hasDrafts } from "../lib/drafts.js"
import { fakeAuth, makeSession } from "../test/fakeAuth.js"
import { servePlayerApi } from "../test/fixtures.js"
import { servePlay, sessionView } from "../test/playFixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const user = userEvent.setup()
const WARNING = { name: "Are you still there?" }
const IDLE_MESSAGE = /signed out after 30 minutes without activity/

// Only the date is faked; the tests move it themselves
beforeEach(() => {
  servePlayerApi()
  vi.useFakeTimers({ toFake: ["Date"] })
})
afterEach(() => vi.useRealTimers())

// A session whose token names this sign-in
const signedInAs = (id) => ({
  ...makeSession(),
  access_token: `x.${btoa(JSON.stringify({ session_id: id }))}.x`,
})

// Let this many minutes pass, then have the page look at the clock
function pass(minutes) {
  act(() => {
    vi.setSystemTime(Date.now() + minutes * 60_000)
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

// Open the case list, signed in
async function openList(session = makeSession()) {
  const view = renderRoute("/disciplines", { session })
  await screen.findByRole("heading", { name: /Pick your specialty/ })
  return view
}

// The warning if it is showing, else null
const warning = () => screen.queryByRole("dialog", WARNING)

describe("idle sign-out", () => {
  it("warns two minutes before, and is accessible", async () => {
    const { container } = await openList()
    pass(27.9)
    expect(warning()).toBeNull()
    pass(0.6)
    expect(warning()).toHaveAccessibleDescription(/signed out in 1:30/)
    expect(
      screen.getByRole("button", { name: "Stay signed in" }),
    ).toHaveAttribute("autofocus")
    expect(await a11yViolations(container)).toEqual([])
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  it("signs out after 30 minutes and says why", async () => {
    await openList()
    pass(30)
    await screen.findByText(IDLE_MESSAGE)
    expect(fakeAuth.signOut).toHaveBeenCalledWith({ scope: "local" })
    expect(warning()).toBeNull()
    expect(localStorage.getItem("last-activity")).toBeNull()
  })

  it.each([["Stay signed in"], ["Close"]])(
    "starts again on %s",
    async (name) => {
      await openList()
      pass(29)
      await user.click(screen.getByRole("button", { name }))
      expect(warning()).toBeNull()
      pass(27)
      expect(warning()).toBeNull()
      expect(fakeAuth.signOut).not.toHaveBeenCalled()
    },
  )

  it("starts again on input", async () => {
    await openList()
    pass(27)
    fireEvent.keyDown(document.body, { key: "a" })
    pass(27)
    expect(warning()).toBeNull()
  })

  // A nudged desk must not answer the question
  it("ignores other input once the warning is due", async () => {
    await openList()
    pass(29)
    fireEvent.keyDown(document.body, { key: "a" })
    expect(warning()).not.toBeNull()
    pass(1)
    await screen.findByText(IDLE_MESSAGE)
  })

  // The computer slept: input arrives before any timer has run
  it("doesn't let input revive an idle session", async () => {
    await openList()
    vi.setSystemTime(Date.now() + 60 * 60_000)
    fireEvent.keyDown(document.body, { key: "a" })
    await screen.findByText(IDLE_MESSAGE)
  })

  // The page moved under a still pointer
  it("counts only real pointer movement", async () => {
    await openList()
    // Send a pointer move at this screen position
    const move = (screenX) => {
      const event = new MouseEvent("pointermove", { bubbles: true, screenX })
      act(() => document.body.dispatchEvent(event))
    }
    move(1)
    pass(27)
    move(1)
    pass(1.5)
    expect(warning()).not.toBeNull()
    await user.click(screen.getByRole("button", { name: "Stay signed in" }))
    pass(27)
    move(2)
    pass(27)
    expect(warning()).toBeNull()
  })
})

describe("idle time across tabs and visits", () => {
  it("counts input in another tab, even during the warning", async () => {
    await openList()
    pass(29)
    expect(warning()).not.toBeNull()
    recordActivity("")
    pass(0)
    expect(warning()).toBeNull()
  })

  it("passes the reason on to other tabs", async () => {
    const other = new BroadcastChannel("diagnosis-unknown-session-ended")
    const heard = []
    other.onmessage = (event) => heard.push(event.data)
    try {
      await openList()
      pass(30)
      await waitFor(() => expect(heard).toEqual(["idle"]))
    } finally {
      other.close()
    }
  })

  // The browser was closed, or the tab was unloaded, meanwhile
  it("ends a session that went idle while closed", async () => {
    recordActivity("first")
    vi.setSystemTime(Date.now() + 31 * 60_000)
    renderRoute("/disciplines", { session: signedInAs("first") })
    await screen.findByText(IDLE_MESSAGE)
  })

  it("doesn't hold an old time against a new sign-in", async () => {
    recordActivity("first")
    vi.setSystemTime(Date.now() + 31 * 60_000)
    await openList(signedInAs("second"))
    pass(1)
    expect(warning()).toBeNull()
    expect(fakeAuth.signOut).not.toHaveBeenCalled()
  })

  it("copes with a clock put back and a damaged value", async () => {
    await openList()
    pass(-600)
    pass(29)
    expect(warning()).not.toBeNull()
    // This tab still knows the time itself
    localStorage.setItem("last-activity", "{")
    pass(0)
    expect(warning()).not.toBeNull()
  })
})

describe("the clock and the session", () => {
  // An untouched page: nothing but the timer looks at the clock
  it("warns and signs out with no events at all", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
    await openList()
    act(() => vi.advanceTimersByTime(28.5 * 60_000))
    expect(warning()).not.toBeNull()
    act(() => vi.advanceTimersByTime(2 * 60_000))
    await screen.findByText(IDLE_MESSAGE)
  })

  it("keeps the idle time over a token refresh", async () => {
    await openList(signedInAs("first"))
    pass(27)
    act(() => fakeAuth.setSession(signedInAs("first"), "TOKEN_REFRESHED"))
    pass(1.5)
    expect(warning()).not.toBeNull()
  })

  // For example, the password was asked for again
  it("starts again on a new sign-in", async () => {
    await openList(signedInAs("first"))
    pass(29)
    act(() => fakeAuth.setSession(signedInAs("second")))
    pass(27)
    expect(warning()).toBeNull()
  })

  // A tab that hasn't heard of the new sign-in must not restart it
  it("leaves another sign-in's time alone", async () => {
    await openList(signedInAs("first"))
    recordActivity("second")
    const stored = localStorage.getItem("last-activity")
    pass(5)
    expect(localStorage.getItem("last-activity")).toBe(stored)
  })

  it("says nothing about idling after Sign out", async () => {
    await openList()
    pass(29)
    const dialog = within(warning())
    await user.click(dialog.getByRole("button", { name: "Sign out" }))
    await screen.findByRole("dialog", { name: "Sign in" })
    expect(screen.queryByText(IDLE_MESSAGE)).toBeNull()
  })

  it("works when the browser blocks storage", async () => {
    // What a browser does when site data is blocked
    const refuse = () => {
      throw new DOMException("blocked", "SecurityError")
    }
    const spies = ["getItem", "setItem", "removeItem"].map((name) =>
      vi.spyOn(Storage.prototype, name).mockImplementation(refuse),
    )
    try {
      await openList()
      pass(29)
      await user.click(screen.getByRole("button", { name: "Stay signed in" }))
      expect(warning()).toBeNull()
      pass(30)
      await screen.findByText(IDLE_MESSAGE)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })
})

describe("work kept over an idle sign-out", () => {
  const NOTE = {
    id: "n1",
    body: "Check the drugs",
    createdAt: "2026-10-30T10:10:00Z",
    updatedAt: null,
  }

  // Open a play page that has one note
  async function openPlay() {
    servePlay(sessionView({ notes: [NOTE] }))
    const view = renderRoute("/play/s1", { session: makeSession() })
    await screen.findByLabelText("New note")
    return view
  }

  // Go idle, then sign in (as this user) and open the page again
  async function idleAndBack(router, session = makeSession()) {
    pass(30)
    await screen.findByText(IDLE_MESSAGE)
    await act(async () => {
      fakeAuth.setSession(session)
      await router.navigate("/play/s1")
    })
    await screen.findByLabelText("New note")
  }

  // Start editing the note and add to it
  async function editNote() {
    await user.click(screen.getByRole("button", { name: "Edit" }))
    await user.type(screen.getByLabelText("Edit note"), " again")
  }

  it("brings back half-typed notes", async () => {
    const { router } = await openPlay()
    await user.type(screen.getByLabelText("New note"), "Maybe TB")
    await editNote()
    await idleAndBack(router)
    expect(screen.getByLabelText("New note")).toHaveValue("Maybe TB")
    expect(screen.getByLabelText("Edit note")).toHaveValue(
      "Check the drugs again",
    )
    expect(screen.queryByText(/This note was changed/)).toBeNull()
  })

  it("never shows them to another user", async () => {
    const { router } = await openPlay()
    await user.type(screen.getByLabelText("New note"), "Maybe TB")
    await idleAndBack(router, makeSession({ id: "someone-else" }))
    expect(screen.getByLabelText("New note")).toHaveValue("")
    expect(hasDrafts()).toBe(false)
  })

  // Nothing typed, or given up: nothing to keep
  it("keeps nothing for an unchanged or cancelled edit", async () => {
    await openPlay()
    await user.click(screen.getByRole("button", { name: "Edit" }))
    expect(hasDrafts()).toBe(false)
    await user.type(screen.getByLabelText("Edit note"), "!")
    expect(hasDrafts()).toBe(true)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(hasDrafts()).toBe(false)
  })

  it("warns when the note was changed elsewhere meanwhile", async () => {
    const { router } = await openPlay()
    await editNote()
    servePlay(sessionView({ notes: [{ ...NOTE, body: "Newer text" }] }))
    await idleAndBack(router)
    await screen.findByText(/This note was changed since you started/)
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    screen.getByText("Newer text")
  })

  // The session ends while the note is on its way, and it is saved
  it("forgets a note saved after the page closed", async () => {
    await openPlay()
    const held = Promise.withResolvers()
    server.use(
      http.post(apiUrl("/sessions/s1/notes"), async () => {
        await held.promise
        return HttpResponse.json({ ...NOTE, id: "n2" }, { status: 201 })
      }),
    )
    await user.type(screen.getByLabelText("New note"), "Maybe TB")
    await user.click(screen.getByRole("button", { name: "Add note" }))
    pass(30)
    await screen.findByText(IDLE_MESSAGE)
    expect(hasDrafts()).toBe(true)
    held.resolve()
    await waitFor(() => expect(hasDrafts()).toBe(false))
  })

  it("brings back an unsent report", async () => {
    const { router } = await openPlay()
    const link = { name: "Report a problem with this case" }
    await user.click(screen.getByRole("button", link))
    await user.type(screen.getByLabelText("What's wrong?"), "Wrong dose")
    await idleAndBack(router)
    await user.click(screen.getByRole("button", link))
    expect(screen.getByLabelText("What's wrong?")).toHaveValue("Wrong dose")
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(hasDrafts()).toBe(false)
  })
})
