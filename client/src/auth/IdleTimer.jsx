// Author:      Wajid Ali Saleem Chaudhry
// Description: Signs out after 30 minutes without input in any of the
//              app's tabs, warning first with a way to stay signed in
//              (WCAG 2.2.1).

import { useEffect, useId, useState } from "react"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { Modal } from "../components/Modal.jsx"
import {
  WARN_MS,
  idleTimeLeft,
  recordActivity,
  signInId,
  startActivity,
} from "../lib/activity.js"
import { useAuth } from "./auth.js"

const TICK_MS = 1000

// click and input also cover assistive tech that sends no key or
// pointer events
const INPUT_EVENTS = [
  "pointermove",
  "pointerdown",
  "touchmove",
  "wheel",
  "keydown",
  "click",
  "input",
]

// Seconds as "1:05"
const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`

// Lets the browser focus this button, not ×, when the dialog opens
// (React's autoFocus runs too early, while the dialog is closed)
const focusFirst = (button) => button?.setAttribute("autofocus", "")

// Watch for input and end an idle session; renders only the warning.
// Mount while signed in.
export function IdleTimer() {
  const { session, signOut, endIdle } = useAuth()
  const id = signInId(session)
  // Seconds left while warning, else null
  const [seconds, setSeconds] = useState(null)
  const textId = useId()

  useEffect(() => {
    startActivity(id)
    let ending = false
    let lastInput = 0
    let spot = null

    // Update the warning, or sign out; returns the time left. Reads
    // the clock each time, as timers stop while a computer sleeps.
    const check = () => {
      const left = idleTimeLeft(id)
      setSeconds(left > WARN_MS ? null : Math.max(0, Math.ceil(left / 1000)))
      if (left <= 0 && !ending) {
        ending = true
        // Done or failed; if it failed, the next tick tries again
        const settled = () => (ending = false)
        endIdle().then(settled, settled)
      }
      return left
    }

    // Count input as activity, unless the warning is due: from then on
    // only its button does, so a nudged mouse can't answer it
    const onInput = (event) => {
      if (event.type === "pointermove") {
        // Browsers also send this when the page moves under a still
        // pointer
        const last = spot
        spot = `${event.screenX},${event.screenY}`
        if (last === null || last === spot) return
      }
      const now = Date.now()
      if (Math.abs(now - lastInput) < TICK_MS) return
      lastInput = now
      if (check() > WARN_MS) recordActivity(id)
    }

    const options = { capture: true, passive: true }
    for (const type of INPUT_EVENTS) {
      window.addEventListener(type, onInput, options)
    }
    // Hidden tabs tick slowly, so catch up when shown
    document.addEventListener("visibilitychange", check)
    const timer = setInterval(check, TICK_MS)
    check()
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", check)
      for (const type of INPUT_EVENTS) {
        window.removeEventListener(type, onInput, options)
      }
    }
  }, [id, endIdle])

  // Start the 30 minutes again, unless they ran out before the click
  const stay = () => {
    if (idleTimeLeft(id) <= 0) return
    recordActivity(id)
    setSeconds(null)
  }

  return (
    <Modal
      open={seconds !== null}
      onClose={stay}
      title="Are you still there?"
      describedBy={textId}
    >
      {/* Not a live region: a countdown read out every second would
          drown out everything else */}
      <p id={textId} className="mb-6 text-sm text-muted">
        {seconds === 0
          ? "Signing you out…"
          : "You haven't done anything for a while. To protect your " +
            `account, you'll be signed out in ${clock(seconds ?? 0)}.`}
      </p>
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" onClick={signOut} className={SECONDARY_BUTTON}>
          Sign out
        </button>
        <button
          type="button"
          ref={focusFirst}
          onClick={stay}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-extrabold
            uppercase tracking-widest text-on-accent transition
            hover:bg-accent-hover"
        >
          Stay signed in
        </button>
      </div>
    </Modal>
  )
}
