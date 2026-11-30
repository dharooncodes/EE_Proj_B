// Author:      Wajid Ali Saleem Chaudhry
// Description: The six-digit authenticator code input (M4).

import { useEffect, useId, useRef } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { CODE_LENGTH } from "./useCode.js"

// The labelled code box; takes the keyboard as soon as it appears,
// because the form it replaced took focus with it. errorId names the
// message about the last code, while there is one.
export function CodeField({ value, onChange, errorId }) {
  const id = useId()
  const input = useRef(null)
  useEffect(() => input.current.focus(), [])

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        6-digit code from your authenticator app
      </label>
      <input
        ref={input}
        id={id}
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        value={value}
        // Apps often show "123 456", so spaces and the rest are dropped
        onChange={(event) =>
          onChange(event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))
        }
        className={`${FIELD_CLASS} font-mono text-lg tracking-widest`}
      />
    </div>
  )
}
