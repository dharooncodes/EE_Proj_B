// Author:      Wajid Ali Saleem Chaudhry
// Description: Change password section — checks the current password
//              (with a CAPTCHA, as sign-in does), sets the new one,
//              then signs out every other device.

import { useId, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Turnstile } from "../components/Turnstile.jsx"
import { authClient } from "../lib/authClient.js"
import { MIN_PASSWORD, authErrorMessage } from "./auth.js"

const PANEL = "space-y-4 rounded-2xl border border-line bg-panel p-6"

// What's wrong with the typed passwords before asking Supabase, or null
function problemWith({ current, next, confirm }) {
  if (next.length < MIN_PASSWORD) {
    return `Choose a new password of at least ${MIN_PASSWORD} characters.`
  }
  if (next !== confirm) return "The new passwords don't match."
  if (next === current) return "Your new password must differ from the old one."
  return null
}

// A labelled password box
function PasswordField({ label, autoComplete, value, onChange }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      <input
        id={id}
        type="password"
        autoComplete={autoComplete}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={FIELD_CLASS}
      />
    </div>
  )
}

// Current + new + confirm, the human check, and Update password
export function ChangePassword({ profile }) {
  const empty = { current: "", next: "", confirm: "" }
  const [fields, setFields] = useState(empty)
  const [captcha, setCaptcha] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  // Field setter for one of the three boxes
  const set = (name) => (value) => {
    setFields((old) => ({ ...old, [name]: value }))
    setDone(false)
  }

  // Check the old password, set the new one, end other sessions
  const submit = async (event) => {
    event.preventDefault()
    const problem = problemWith(fields)
    if (problem) {
      setError(problem)
      return
    }
    setBusy(true)
    setError(null)
    let failure
    try {
      const signIn = await authClient.signInWithPassword({
        email: profile.email,
        password: fields.current,
        options: { captchaToken: captcha },
      })
      failure = signIn.error
      if (!failure) {
        const update = await authClient.updateUser({ password: fields.next })
        failure = update.error
      }
      if (!failure) await authClient.signOut({ scope: "others" })
    } catch (thrown) {
      failure = thrown
    }
    setBusy(false)
    setCaptcha(null)
    setCaptchaKey((key) => key + 1) // tokens are single-use
    if (failure) {
      setError(
        failure.code === "invalid_credentials"
          ? "Your current password is wrong."
          : authErrorMessage(failure),
      )
    } else {
      setFields(empty)
      setDone(true)
    }
  }

  return (
    <form onSubmit={submit} className={PANEL} aria-labelledby="pw-heading">
      <h2 id="pw-heading" className="font-serif text-2xl font-bold">
        Change password
      </h2>
      <p className="text-sm text-muted">
        You&apos;ll stay signed in here; other devices are signed out.
      </p>
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        value={fields.current}
        onChange={set("current")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PasswordField
          label="New password"
          autoComplete="new-password"
          value={fields.next}
          onChange={set("next")}
        />
        <PasswordField
          label="Confirm new password"
          autoComplete="new-password"
          value={fields.confirm}
          onChange={set("confirm")}
        />
      </div>
      <p className="text-xs text-muted">
        At least {MIN_PASSWORD} characters; a few unrelated words work well.
      </p>
      <Turnstile
        key={captchaKey}
        onToken={setCaptcha}
        onError={() => setError(authErrorMessage({ code: "captcha_failed" }))}
      />
      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={busy || !captcha}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-bold
            uppercase tracking-widest text-on-accent disabled:opacity-50"
        >
          {busy ? "Updating…" : "Update password"}
        </button>
        <p role="status" className="text-sm text-muted">
          {done && "Password changed. Other devices are signed out."}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </form>
  )
}
