// Author:      Wajid Ali Saleem Chaudhry
// Description: When this browser's user last did something, shared by
//              every tab through localStorage, and how long is left
//              before the session counts as idle.

export const IDLE_MINUTES = 30 // the sign-out message says this too
export const WARN_MS = 2 * 60_000 // how long the warning shows
const IDLE_MS = IDLE_MINUTES * 60_000

const STORAGE_KEY = "last-activity"

// The sign-in a session belongs to: a token refresh keeps it, signing
// in again changes it ("" if the token can't be read)
export function signInId(session) {
  try {
    const payload = session.access_token.split(".")[1]
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/")
    return JSON.parse(atob(base64)).session_id ?? ""
  } catch {
    return ""
  }
}

// This tab's copy, for browsers that block or fill up localStorage
let memory = null

// Note that the user did something just now
export function recordActivity(id) {
  memory = { id, at: Date.now() }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory))
  } catch {
    // Storage blocked or full: this tab still counts on its own
  }
}

// Forget the time: the session ended
export function clearActivity() {
  memory = null
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage blocked: nothing was stored
  }
}

// What the last active tab stored, else null
function readStored() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY))
  } catch {
    return null
  }
}

// When this sign-in was last used, in any tab, else null. Times ahead
// of the clock are ignored: it was put back since.
function lastTime(id) {
  const now = Date.now()
  const times = [memory, readStored()]
    .filter((entry) => entry?.id === id && entry.at <= now)
    .map((entry) => entry.at)
  return times.length ? Math.max(...times) : null
}

// Start counting for a new sign-in; one already counting carries on
export function startActivity(id) {
  if (lastTime(id) === null) recordActivity(id)
}

// Milliseconds until this sign-in is idle (0 or less = it is)
export function idleTimeLeft(id) {
  const now = Date.now()
  const at = lastTime(id)
  if (at !== null) return IDLE_MS - (now - at)
  // Count from now, in this tab only: the stored time may belong to a
  // newer sign-in this tab hasn't heard of yet
  memory = { id, at: now }
  return IDLE_MS
}
