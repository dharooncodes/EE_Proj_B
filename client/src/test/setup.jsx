// Author:      Wajid Ali Saleem Chaudhry
// Description: Vitest setup — DOM matchers, a <dialog> polyfill for
//              jsdom, fake auth + CAPTCHA, the mock API server and
//              per-test cleanup.

import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterAll, afterEach, beforeAll, beforeEach, vi } from "vitest"
import { fakeAuth } from "./fakeAuth.js"
import { server } from "./server.js"

// --- jsdom gaps ---

// jsdom has <dialog> but not showModal/close; mimic the open state
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function close() {
    if (!this.open) return
    this.open = false
    this.dispatchEvent(new Event("close"))
  }
}

// jsdom logs "not implemented" for every scroll
window.scrollTo = () => {}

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

// Any request without a handler fails the test, so nothing is missed
beforeAll(() => server.listen({ onUnhandledRequest: "error" }))
afterEach(() => {
  server.resetHandlers()
  cleanup()
  localStorage.clear()
  document.documentElement.className = ""
})
afterAll(() => server.close())
