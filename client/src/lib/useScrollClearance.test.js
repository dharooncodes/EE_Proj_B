// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for useScrollClearance — the scroll padding that
//              keeps focus out from under a sticky bar (WCAG 2.4.11).

import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useScrollClearance } from "./useScrollClearance.js"

const root = document.documentElement

// A stand-in bar element with a fixed height
const bar = (height) => ({ offsetHeight: height })

afterEach(() => {
  root.style.scrollPaddingTop = ""
  root.style.scrollPaddingBottom = ""
  vi.unstubAllGlobals()
})

describe("useScrollClearance", () => {
  // The bar's height plus a small gap, on the matching edge
  it.each([
    ["top", "scrollPaddingTop"],
    ["bottom", "scrollPaddingBottom"],
  ])("pads the %s edge by the bar's height", (edge, property) => {
    const { result } = renderHook(() => useScrollClearance(edge))

    result.current(bar(40))

    expect(root.style[property]).toBe("48px")
  })

  // A bar hidden at this width (no height) takes no room
  it("adds no padding for a hidden bar", () => {
    const { result } = renderHook(() => useScrollClearance("top"))

    result.current(bar(0))

    expect(root.style.scrollPaddingTop).toBe("")
  })

  // Unmounting the bar (ref called with null) clears the padding
  it("clears the padding when the bar goes", () => {
    const { result } = renderHook(() => useScrollClearance("top"))
    result.current(bar(40))

    result.current(null)

    expect(root.style.scrollPaddingTop).toBe("")
  })

  // The bar is re-measured when it resizes, and the old observer stops
  it("follows the bar's height while it is mounted", () => {
    const observers = []
    vi.stubGlobal(
      "ResizeObserver",
      class {
        // Keep the callback so the test can fire a resize
        constructor(callback) {
          this.callback = callback
          this.observe = vi.fn()
          this.disconnect = vi.fn()
          observers.push(this)
        }
      },
    )
    const { result } = renderHook(() => useScrollClearance("bottom"))
    const element = bar(40)

    result.current(element)
    element.offsetHeight = 60
    observers[0].callback()

    expect(observers[0].observe).toHaveBeenCalledWith(element)
    expect(root.style.scrollPaddingBottom).toBe("68px")

    result.current(null)

    expect(observers[0].disconnect).toHaveBeenCalled()
    expect(root.style.scrollPaddingBottom).toBe("")
  })
})
