// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the real Turnstile widget (setup.jsx swaps it
//              for buttons everywhere else): script loading, the
//              token callbacks, retry after a failed load and cleanup.

import { render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.unmock("./Turnstile.jsx")

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile"

let Turnstile
let turnstileApi

// The Turnstile script tags added to <head> so far
const scripts = () =>
  [...document.head.querySelectorAll("script")].filter((s) =>
    s.src.startsWith(SCRIPT_SRC),
  )

// The options the widget passed to turnstile.render
const renderOptions = () => turnstileApi.render.mock.calls[0][1]

beforeEach(async () => {
  // A fresh module each test, so its shared script promise starts empty
  vi.resetModules()
  ;({ Turnstile } = await import("./Turnstile.jsx"))
  turnstileApi = { render: vi.fn(() => "widget-1"), remove: vi.fn() }
})

afterEach(() => {
  scripts().forEach((s) => s.remove())
  delete window.turnstile
})

// Pretend Cloudflare's script arrived and defined window.turnstile
function loadScript(script) {
  window.turnstile = turnstileApi
  script.dispatchEvent(new Event("load"))
}

describe("Turnstile", () => {
  // The script is added once, async, and the widget renders into the box
  it("loads the script and renders the widget", async () => {
    const { container } = render(<Turnstile onToken={vi.fn()} />)
    expect(scripts()).toHaveLength(1)
    expect(scripts()[0].async).toBe(true)

    loadScript(scripts()[0])

    await waitFor(() => expect(turnstileApi.render).toHaveBeenCalled())
    expect(turnstileApi.render.mock.calls[0][0]).toBe(container.firstChild)
  })

  // Solved, expired and errored challenges reach the latest callbacks
  it("reports tokens, expiry and errors", async () => {
    const onToken = vi.fn()
    const onError = vi.fn()
    render(<Turnstile onToken={onToken} onError={onError} />)
    loadScript(scripts()[0])
    await waitFor(() => expect(turnstileApi.render).toHaveBeenCalled())

    renderOptions().callback("token-1")
    renderOptions()["expired-callback"]()
    renderOptions()["error-callback"]()

    expect(onToken.mock.calls).toEqual([["token-1"], [null]])
    expect(onError).toHaveBeenCalledOnce()
  })

  // A second widget reuses the script already on the page
  it("shares one script between widgets", async () => {
    render(<Turnstile onToken={vi.fn()} />)
    render(<Turnstile onToken={vi.fn()} />)
    expect(scripts()).toHaveLength(1)

    loadScript(scripts()[0])

    await waitFor(() => expect(turnstileApi.render).toHaveBeenCalledTimes(2))
  })

  // A failed load reports an error, and the next widget tries again
  it("reports a failed load and retries on the next mount", async () => {
    const onError = vi.fn()
    const first = render(<Turnstile onToken={vi.fn()} onError={onError} />)
    scripts()[0].dispatchEvent(new Event("error"))
    await waitFor(() => expect(onError).toHaveBeenCalledOnce())
    first.unmount()

    render(<Turnstile onToken={vi.fn()} />)

    expect(scripts()).toHaveLength(2)
  })

  // Unmounting removes the rendered widget
  it("removes the widget on unmount", async () => {
    const { unmount } = render(<Turnstile onToken={vi.fn()} />)
    loadScript(scripts()[0])
    await waitFor(() => expect(turnstileApi.render).toHaveBeenCalled())

    unmount()

    expect(turnstileApi.remove).toHaveBeenCalledWith("widget-1")
  })

  // A widget unmounted before the script loads never renders
  it("does not render after an early unmount", async () => {
    const { unmount } = render(<Turnstile onToken={vi.fn()} />)
    unmount()

    loadScript(scripts()[0])
    // Let the script promise settle
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(turnstileApi.render).not.toHaveBeenCalled()
    expect(turnstileApi.remove).not.toHaveBeenCalled()
  })
})
