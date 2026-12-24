// Author:      Wajid Ali Saleem Chaudhry
// Description: Change password section — checks the current password
//              (with a CAPTCHA, as sign-in does), sets the new one,
//              then signs out every other device.

import { useId, useRef, useState } from "react"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Turnstile } from "../components/Turnstile.jsx"
import { authClient } from "../lib/authClient.js"
import {
  MIN_PASSWORD,
  OTHERS_FAILED,
  authErrorMessage,
  signOutOthers,
} from "./auth.js"
import { useRecheckOnLeave } from "./codeGate.js"
import { CodeForm } from "./CodeForm.jsx"
import { needsCode } from "./mfa.js"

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
  const [codeStep, setCodeStep] = useState(false)
  const [othersLeft, setOthersLeft] = useState(false) // sign-out failed
  const statusRef = useRef(null)
  useRecheckOnLeave(codeStep)

  // Field setter for one of the three boxes
  const set = (name) => (value) => {
    setFields((old) => ({ ...old, [name]: value }))
    setDone(false)
  }

  // Set the new password, then end the other sessions
  const change = async () => {
    const update = await authClient.updateUser({
      password: fields.next,
      current_password: fields.current, // Supabase checks it again
    })
    return update.error ?? signOutOthers()
  }

  // Run an Auth step; resolves to its error, thrown ones included
  const attempt = async (step) => {
    setBusy(true)
    setError(null)
    try {
      return await step()
    } catch (thrown) {
      return thrown
    } finally {
      setBusy(false)
    }
  }

  // Show why it failed, or clear the boxes and say it worked. A failed
  // sign-out still changed the password, so the boxes clear for it too.
  const settle = (failure) => {
    const changed = !failure || failure.code === OTHERS_FAILED
    // Only a finished sign-out hides the retry; other failures keep it
    if (failure?.code === OTHERS_FAILED) setOthersLeft(true)
    else if (!failure) setOthersLeft(false)
    if (changed) setFields(empty)
    if (!failure) setDone(true)
    else {
      setError(
        failure.code === "invalid_credentials"
          ? "Your current password is wrong."
          : authErrorMessage(failure),
      )
    }
  }

  // Try signing the other devices out again after that step failed.
  // The button goes on success, so focus moves to the status line.
  const retryOthers = async () => {
    const failure = await attempt(signOutOthers)
    settle(failure)
    if (!failure) statusRef.current?.focus()
  }

  // Check the old password first. With two-step sign-in that new
  // session owes a code before Supabase changes the password (M4).
  const submit = async (event) => {
    event.preventDefault()
    const problem = problemWith(fields)
    if (problem) {
      setError(problem)
      return
    }
    let owed = false
    const failure = await attempt(async () => {
      const signIn = await authClient.signInWithPassword({
        email: profile.email,
        password: fields.current,
        options: { captchaToken: captcha },
      })
      if (signIn.error) return signIn.error
      owed = await needsCode()
      return owed ? null : change()
    })
    setCaptcha(null)
    setCaptchaKey((key) => key + 1) // tokens are single-use
    if (owed) setCodeStep(true)
    else settle(failure)
  }

  // The code was accepted: carry on with the change
  const afterCode = async () => {
    setCodeStep(false)
    settle(await attempt(change))
  }

  if (codeStep) {
    return (
      <section className={PANEL} aria-labelledby="pw-heading">
        <h2 id="pw-heading" className="font-serif text-2xl font-bold">
          Change password
        </h2>
        <p className="text-sm text-muted">
          Enter your authenticator code to finish changing your password.
        </p>
        <CodeForm onVerified={afterCode}>
          <button
            type="button"
            onClick={() => setCodeStep(false)}
            className={SECONDARY_BUTTON}
          >
            Cancel
          </button>
        </CodeForm>
      </section>
    )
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
        <p
          ref={statusRef}
          tabIndex={-1}
          role="status"
          className="text-sm text-muted"
        >
          {done && "Password changed. Other devices are signed out."}
        </p>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {othersLeft && (
        <button
          type="button"
          disabled={busy}
          onClick={retryOthers}
          className={SECONDARY_BUTTON}
        >
          Sign out other devices
        </button>
      )}
    </form>
  )
}
