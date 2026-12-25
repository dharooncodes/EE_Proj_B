// Author:      Wajid Ali Saleem Chaudhry
// Description: Tells signed-out visitors why their session ended, when
//              they didn't end it, and that unsaved work was kept.

import { IDLE_MINUTES } from "../lib/activity.js"
import { hasDrafts } from "../lib/drafts.js"
import { useAuth } from "./auth.js"

// Why the last session ended -> what the user is told
const MESSAGES = {
  expired: "Your session expired. Please sign in again.",
  idle:
    `You were signed out after ${IDLE_MINUTES} minutes without activity. ` +
    "Please sign in again.",
  deleted: "This account has been deleted.",
}

// The message, or nothing while signed in or with nothing to say. Kept
// work is mentioned after a normal sign-out too. id lets a dialog
// point at it.
export function SessionEnded({ id }) {
  const { session, ended } = useAuth()
  const kept = ended !== "deleted" && hasDrafts()
  if (session || (!ended && !kept)) return null
  return (
    <div id={id} role="status" className="mb-6 space-y-1 text-sm text-ink-2">
      {ended && <p>{MESSAGES[ended]}</p>}
      {kept && (
        <p>
          Your unsaved changes are kept in this tab. Don&apos;t close or reload
          it before you sign in.
        </p>
      )}
    </div>
  )
}
