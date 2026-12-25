// Author:      Wajid Ali Saleem Chaudhry
// Description: State for a form whose unsent input should survive
//              signing in again (kept in memory, see lib/drafts.js).

import { useState } from "react"
import { dropDraft, keepDraft, readDraft } from "../lib/drafts.js"
import { useAuth } from "./auth.js"

// Like useState(empty), but starts from the value kept under key. The
// setter also keeps the new value, or forgets it if keep is false (by
// default, when the value is empty). The third item reads the kept
// value again, for a form that shares its key with another.
export function useKept(key, empty) {
  const { session } = useAuth()
  const [userId] = useState(session.user.id)
  const [value, setValue] = useState(() => readDraft(userId, key) ?? empty)

  // Change the value and what is kept of it
  const change = (next, keep = Boolean(next)) => {
    setValue(next)
    if (keep) keepDraft(userId, key, next)
    else dropDraft(userId, key)
  }

  // Take over what another form with this key has kept or forgotten
  const reread = () => setValue(readDraft(userId, key) ?? empty)
  return [value, change, reread]
}
