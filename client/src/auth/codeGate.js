// Author:      Wajid Ali Saleem Chaudhry
// Description: Lets a code step inside a page tell the guard to check
//              the session again (M4). A re-typed password starts one
//              step down, so leaving that step must not leave the page
//              half signed in.

import { createContext, useContext, useEffect } from "react"

// Provided by the guard on signed-in pages; does nothing elsewhere
export const CodeGateContext = createContext(() => {})

// While active, a code step is open. When it closes for any reason
// (Cancel, Escape, a closed dialog or a verified code) the guard looks
// again, and shows its own code screen if one is still owed.
export function useRecheckOnLeave(active) {
  const recheck = useContext(CodeGateContext)
  useEffect(() => {
    if (!active) return undefined
    return () => recheck()
  }, [active, recheck])
}
