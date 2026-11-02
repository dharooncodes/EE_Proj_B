// Author:      Wajid Ali Saleem Chaudhry
// Description: "I accept the disclaimer and terms" checkbox (S22),
//              shared by sign-up and the first-login accept screen.

import { useId } from "react"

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
        I have read and accept the disclaimer and terms of use.
      </label>
    </div>
  )
}
