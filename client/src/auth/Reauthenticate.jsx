// Author:      Wajid Ali Saleem Chaudhry
// Description: The "enter your password again" step (password plus
//              CAPTCHA) shown before a destructive action whose API
//              answered 403 REAUTH_REQUIRED.

import { useId, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Turnstile } from "../components/Turnstile.jsx"
import { authClient } from "../lib/authClient.js"
import { authErrorMessage } from "./auth.js"

const DANGER_BUTTON =
  "rounded-lg border border-danger px-4 py-2 text-sm font-bold " +
  "uppercase tracking-widest text-danger disabled:cursor-not-allowed " +
  "disabled:opacity-50"

const PLAIN_BUTTON =
  "rounded-lg border border-line-strong px-4 py-2 text-sm uppercase " +
  "tracking-widest hover:text-accent"

// Password + CAPTCHA, shown when the API wants a fresh sign-in. Calls
// onConfirmed once Supabase accepts the password. purpose finishes
// "enter your password again to …".
export function Reauthenticate({
  email,
  purpose,
  onConfirmed,
  onCancel,
  confirmLabel = "Confirm and delete",
}) {
  const passwordId = useId()
  const [password, setPassword] = useState("")
  const [captcha, setCaptcha] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  // A token, or null when the check expired (it must be redone)
  const onToken = (token) => {
    setCaptcha(token)
    if (token === null) {
      setError("The human check expired. Please complete it again.")
    } else {
      setError(null)
    }
  }

  // Sign in again with the typed password; a fresh CAPTCHA each try
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    let failure
    try {
      const result = await authClient.signInWithPassword({
        email,
        password,
        options: { captchaToken: captcha },
      })
      failure = result.error
    } catch (thrown) {
      failure = thrown
    }
    setBusy(false)
    setCaptcha(null)
    setCaptchaKey((key) => key + 1)
    if (failure) setError(authErrorMessage(failure))
    else onConfirmed()
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        For your safety, enter your password again to {purpose}.
      </p>
      <div>
        <label htmlFor={passwordId} className="mb-1 block text-sm text-muted">
          Password
        </label>
        <input
          id={passwordId}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      <Turnstile
        key={captchaKey}
        onToken={onToken}
        onError={() => setError(authErrorMessage({ code: "captcha_failed" }))}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || !captcha || !password}
          className={DANGER_BUTTON}
        >
          {busy ? "Checking…" : confirmLabel}
        </button>
      </div>
    </form>
  )
}
