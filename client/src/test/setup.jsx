// Author:      Wajid Ali Saleem Chaudhry
// Description: Vitest setup — DOM matchers, jsdom gaps (<dialog>,
//              canvas), fake auth + CAPTCHA, the mock API server (any
//              unmocked request fails the test) and per-test cleanup.

import "@testing-library/jest-dom/vitest"
import { cleanup, configure } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from "vitest"
import { clearActivity } from "../lib/activity.js"
import { dropOtherDrafts } from "../lib/drafts.js"
import { fakeAuth } from "./fakeAuth.js"
import { server } from "./server.js"

// --- jsdom gaps ---

// jsdom has <dialog> but not showModal/close; mimic the open state and
// giving focus back to whatever had it, as browsers do
const focusBefore = new WeakMap()
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    focusBefore.set(this, document.activeElement)
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close() {
    if (!this.open) return
    this.open = false
    focusBefore.get(this)?.focus()
    this.dispatchEvent(new Event("close"))
  }
}

// jsdom logs "not implemented" for every scroll
window.scrollTo = () => {}

// jsdom has no canvas: return null (as it does) without the "not
// implemented" log that axe and the avatar code trigger
HTMLCanvasElement.prototype.getContext = () => null

// A page's first visit imports its code; on a busy machine that can
// outlast the default 1 s wait of findBy* and waitFor
configure({ asyncUtilTimeout: 3000 })

// --- Fakes for Supabase Auth and Turnstile ---

vi.mock("../lib/authClient.js", async () => ({
  authClient: (await import("./fakeAuth.js")).fakeAuth,
}))

// Buttons that "solve" the CAPTCHA with a fixed token, or let it
// expire as Turnstile does after a few minutes
vi.mock("../components/Turnstile.jsx", () => ({
  Turnstile: ({ onToken }) => (
    <>
      <button type="button" onClick={() => onToken("captcha-ok")}>
        Complete CAPTCHA
      </button>
      <button type="button" onClick={() => onToken(null)}>
        Expire CAPTCHA
      </button>
    </>
  ),
}))

beforeEach(() => fakeAuth.reset())

// --- Mock API ---

// Requests no handler answered (or whose handler threw), as
// "METHOD /path ... (during: test)"
const unhandled = []
// Ids of requests the mock server has seen start but not yet finish
const inFlight = new Set()
const SETTLE_MS = 1000 // most a test's teardown waits for them

// Any request without a handler fails the test, so nothing is missed.
// "error" alone only rejects the fetch, which React Query catches and
// retries quietly, so unanswered requests are also listed and checked.
beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" })
  server.events.on("request:start", ({ requestId }) => inFlight.add(requestId))
  server.events.on("request:end", ({ requestId }) => inFlight.delete(requestId))
  // A handler that throws only rejects the fetch, which React Query
  // swallows like a network error; list it so the test fails
  server.events.on("unhandledException", ({ requestId, request, error }) => {
    inFlight.delete(requestId)
    const during = expect.getState().currentTestName
    const path = new URL(request.url).pathname
    unhandled.push(
      `${request.method} ${path} handler threw: ${error} (during: ${during})`,
    )
  })
  server.events.on("request:unhandled", ({ request }) => {
    const during = expect.getState().currentTestName
    const path = new URL(request.url).pathname
    unhandled.push(`${request.method} ${path} (during: ${during})`)
  })
})

// Wait for requests still on their way to the mock server, so they
// meet this test's handlers rather than the next test's
async function settle() {
  const deadline = Date.now() + SETTLE_MS
  do {
    await new Promise((resolve) => setTimeout(resolve, 0))
  } while (inFlight.size > 0 && Date.now() < deadline)
}

// One hook, so the order is fixed. Unmounting first lets React finish
// rendering a page the test's last step opened, which starts that
// page's requests; they are checked while the handlers still stand.
afterEach(async () => {
  try {
    cleanup()
    await settle()
    const missed = unhandled.splice(0)
    expect(missed, "requests without a mock handler").toEqual([])
  } finally {
    server.resetHandlers()
    localStorage.clear()
    clearActivity()
    dropOtherDrafts()
    document.documentElement.className = ""
  }
})

afterAll(() => server.close())
