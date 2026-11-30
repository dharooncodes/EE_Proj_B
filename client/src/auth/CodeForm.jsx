// Author:      Wajid Ali Saleem Chaudhry
// Description: "Enter your authenticator code" form (M4), used wherever
//              a session has to reach the second step.

import { useEffect, useId, useRef, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { CodeField } from "./CodeField.jsx"
import { refreshSession, useFactors } from "./mfa.js"
import { CODE_LENGTH, useCode } from "./useCode.js"

const BUTTON =
  "w-full rounded-lg bg-accent py-2.5 font-bold uppercase " +
  "tracking-widest text-on-accent transition hover:bg-accent-hover " +
  "disabled:cursor-not-allowed disabled:opacity-50"

// Ask for a code from one of the account's authenticators (a choice
// appears only with more than one). children sit under the button,
// for a way out such as Cancel.
export function CodeForm({ onVerified, children }) {
  const factors = useFactors()
  const [chosen, setChosen] = useState(null)
  const form = useCode(onVerified)
  const selectId = useId()
  const errorId = useId()

  // No authenticator left (removed elsewhere), but the stored session
  // still lists one: refresh it, and there is nothing to ask for
  const none = factors.isSuccess && factors.data.length === 0
  const refreshed = useRef(false)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    if (!none || refreshed.current) return
    refreshed.current = true
    refreshSession().then(onVerified, () => setStuck(true))
  }, [none, onVerified])

  if (factors.isPending || (none && !stuck)) return <Loading />
  if (factors.isError || none) {
    return (
      <div className="space-y-3">
        <LoadError
          message="Could not load your authenticator."
          onRetry={() => factors.refetch()}
        />
        {children}
      </div>
    )
  }
  const factorId = chosen ?? factors.data[0].id

  // Send the typed code
  const submit = (event) => {
    event.preventDefault()
    form.check(factorId)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {factors.data.length > 1 && (
        <div>
          <label htmlFor={selectId} className="mb-1 block text-sm text-muted">
            Authenticator
          </label>
          <select
            id={selectId}
            value={factorId}
            onChange={(event) => setChosen(event.target.value)}
            className={FIELD_CLASS}
          >
            {factors.data.map((factor) => (
              <option key={factor.id} value={factor.id}>
                {factor.friendly_name}
              </option>
            ))}
          </select>
        </div>
      )}
      <CodeField
        value={form.code}
        onChange={form.setCode}
        errorId={form.error ? errorId : undefined}
      />
      {form.error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {form.error}
        </p>
      )}
      <button
        type="submit"
        className={BUTTON}
        disabled={form.busy || form.code.length < CODE_LENGTH}
      >
        {form.busy ? "Checking…" : "Verify code"}
      </button>
      {children}
    </form>
  )
}
