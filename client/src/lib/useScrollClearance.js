// Author:      Wajid Ali Saleem Chaudhry
// Description: Keeps keyboard focus out from under a sticky bar (WCAG
//              2.4.11): tells the browser to stop scrolling the bar's
//              height short of that edge.

import { useCallback, useRef } from "react"

const GAP = 8 // px of air between the bar and the focused control
const PROPERTY = { top: "scrollPaddingTop", bottom: "scrollPaddingBottom" }

// Returns a ref for the bar stuck to edge ("top" or "bottom"); its
// height can change as its text wraps, so it is watched while mounted
export function useScrollClearance(edge) {
  const observer = useRef(null)

  return useCallback(
    (bar) => {
      const root = document.documentElement
      observer.current?.disconnect()
      if (!bar) {
        root.style[PROPERTY[edge]] = ""
        return
      }
      // A bar hidden at this width has no height and needs no room
      const measure = () => {
        const height = bar.offsetHeight
        root.style[PROPERTY[edge]] = height ? `${height + GAP}px` : ""
      }
      measure()
      // Not in jsdom
      if (window.ResizeObserver) {
        observer.current = new ResizeObserver(measure)
        observer.current.observe(bar)
      }
    },
    [edge],
  )
}
