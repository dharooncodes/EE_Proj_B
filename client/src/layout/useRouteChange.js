// Author:      Wajid Ali Saleem Chaudhry
// Description: What a full page load does for free and a client-side
//              route change doesn't: set the tab title, start at the
//              top and move focus to the new page's heading.

import { useEffect, useLayoutEffect, useRef } from "react"
import { useLocation, useMatches, useNavigationType } from "react-router"
import { fullTitle } from "../lib/usePageTitle.js"

// Run once by the page frame
export function useRouteChange() {
  const { pathname, search } = useLocation()
  const navigation = useNavigationType()
  const title = useMatches().at(-1)?.handle?.title
  const previous = useRef(pathname)

  // A layout effect, so it runs before any page's usePageTitle
  useLayoutEffect(() => {
    document.title = fullTitle(title)
  }, [title, pathname])

  useEffect(() => {
    // The first load, and ?query or #hash changes, keep focus
    if (previous.current === pathname) return
    previous.current = pathname
    // The sign-in dialog manages its own focus
    if (new URLSearchParams(search).has("auth")) return
    // Back and forward keep the browser's scroll position
    if (navigation !== "POP") window.scrollTo?.({ top: 0 })
    const main = document.getElementById("main")
    // A page still loading has no heading yet
    const target = main?.querySelector("h1") ?? main
    target?.setAttribute("tabindex", "-1")
    target?.focus({ preventScroll: true })
  }, [pathname, search, navigation])
}
