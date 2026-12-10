// Author:      Wajid Ali Saleem Chaudhry
// Description: "I am 18 or over" checkbox for the sign-up age gate
//              (compliance C2), shared by sign-up and the first-login
//              accept screen. No date of birth is asked for or kept.

import { useId } from "react"

// The minimum age shown and sent to POST /me; the server refuses any
// lower value than its own MIN_AGE setting (default 18)
export const MIN_AGE = 18

// Controlled checkbox: checked + onChange(boolean). minAge = the
// server's minimum when known (accepting again, L1)
export function AgeCheckbox({ checked, onChange, minAge = MIN_AGE }) {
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
      <label htmlFor={id}>I am {minAge} or over.</label>
    </div>
  )
}
