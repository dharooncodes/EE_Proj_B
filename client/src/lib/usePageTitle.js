// Author:      Wajid Ali Saleem Chaudhry
// Description: Browser tab titles (WCAG 2.4.2). The route table gives
//              each page a default; a page whose name comes from data
//              sets it with usePageTitle.

import { useEffect } from "react"
import { useLocation } from "react-router"

const SITE = "Diagnosis Unknown"

// "History · Diagnosis Unknown", or just the site name
export const fullTitle = (name) => (name ? `${name} · ${SITE}` : SITE)

// Name the tab after name; does nothing while name is still empty
export function usePageTitle(name) {
  // A new path resets the route's default, so set the name again
  const { pathname } = useLocation()
  useEffect(() => {
    if (name) document.title = fullTitle(name)
  }, [name, pathname])
}
