// Author:      Wajid Ali Saleem Chaudhry
// Description: "I accept the disclaimer and terms" checkbox (S22),
//              shared by sign-up and the first-login accept screen.
//              Links open the terms and privacy notice (C1) in a new
//              tab so a half-filled form is not lost.

import { useId } from "react"

const LINK = "underline hover:text-accent"

// Controlled checkbox: checked + onChange(boolean)
export function TermsCheckbox({ checked, onChange }) {
  const id = useId()
  return (
    <div className="flex items-start gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 accent-accent"
      />
      <label htmlFor={id}>
        I have read and accept the disclaimer and{" "}
        <a href="/legal/terms" target="_blank" rel="noopener" className={LINK}>
          terms of use
        </a>
        , and I have read the{" "}
        <a
          href="/legal/privacy"
          target="_blank"
          rel="noopener"
          className={LINK}
        >
          privacy notice
        </a>
        . (Both links open in a new tab.)
      </label>
    </div>
  )
}
