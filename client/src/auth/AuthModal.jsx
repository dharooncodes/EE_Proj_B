// Author:      Wajid Ali Saleem Chaudhry
// Description: Sign-in / register / forgot-password modal from the
//              landing mockup, opened by ?auth= in the URL (S1, S4).

import { useEffect, useId, useState } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { AgeCheckbox, MIN_AGE } from "../components/AgeCheckbox.jsx"
import { DisclaimerText } from "../components/Disclaimer.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { TERMS_VERSION } from "../content/legal.js"
import { Modal } from "../components/Modal.jsx"
import { TermsCheckbox } from "../components/TermsCheckbox.jsx"
import { Turnstile } from "../components/Turnstile.jsx"
import { api } from "../lib/api.js"
import { authClient } from "../lib/authClient.js"
import {
  AUTH_VIEWS,
  MIN_PASSWORD,
  authErrorMessage,
  safeNext,
  useAuth,
} from "./auth.js"
import { CodeForm } from "./CodeForm.jsx"
import { needsCode } from "./mfa.js"
import { SessionEnded } from "./SessionEnded.jsx"

const TITLES = {
  login: "Sign in",
  register: "Register",
  forgot: "Reset password",
}

// --- Shared form pieces ---

const BUTTON =
  "w-full rounded-lg bg-accent py-2.5 font-bold uppercase " +
  "tracking-widest text-on-accent transition hover:bg-accent-hover " +
  "disabled:cursor-not-allowed disabled:opacity-50"

// Labelled input
function Field({ label, ...props }) {
  const id = useId()
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
      </label>
      <input id={id} className={FIELD_CLASS} required {...props} />
    </div>
  )
}

// Error line under a form, announced to screen readers
function Status({ error }) {
  if (!error) return null
  return (
    <p role="alert" className="text-sm text-danger">
      {error}
    </p>
  )
}

// Success line. Rendered before it has text, so the text is announced
function Notice({ text }) {
  return (
    <p role="status" className={text ? "text-sm text-accent" : "sr-only"}>
      {text}
    </p>
  )
}

// Run an auth call; returns the Supabase error, or a thrown one
async function attempt(call) {
  try {
    const { error } = await call()
    return error
  } catch (error) {
    return error
  }
}

// One form's submit state: busy flag, messages and a fresh CAPTCHA
// per attempt (tokens are single-use)
function useAuthForm() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [captcha, setCaptcha] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)

  // Run call(captchaToken); on success onDone, else show the error
  const run = async (call, onDone) => {
    setBusy(true)
    setError(null)
    const failure = await attempt(() => call(captcha))
    setCaptcha(null)
    setCaptchaKey((key) => key + 1)
    if (failure) setError(authErrorMessage(failure))
    // Still busy while onDone asks what comes next
    else await onDone()
    setBusy(false)
  }

  const widget = (
    <Turnstile
      key={captchaKey}
      onToken={setCaptcha}
      onError={() => setError(authErrorMessage({ code: "captcha_failed" }))}
    />
  )
  return { busy, error, notice, setNotice, captcha, run, widget }
}

// --- Views ---

// True for staff who have yet to add a required authenticator (M4).
// Any other answer, or none, leaves the destination to the page itself
const owesSetup = () =>
  api("/me").then(
    () => false,
    (error) => error.code === "MFA_SETUP_REQUIRED",
  )

// Email + password sign-in, then a code if the account uses two-step
// sign-in (M4); goes to ?next= on success, except that staff still to
// set it up go to /profile, as public pages would not say so
function LoginForm({ onForgot, codeStep, setCodeStep }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { signOut } = useAuth()
  const form = useAuthForm()

  // Leave the modal for the requested page
  const finish = () => {
    setCodeStep(false)
    navigate(safeNext(params.get("next")), { replace: true })
  }

  // Drop the half-finished sign-in and show the form again
  const startOver = async () => {
    await signOut()
    setCodeStep(false)
  }

  // Sign in, then leave the modal for the requested page
  const submit = (event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    form.run(
      (captchaToken) =>
        authClient.signInWithPassword({
          email: data.get("email"),
          password: data.get("password"),
          options: { captchaToken },
        }),
      async () => {
        if (await needsCode()) setCodeStep(true)
        else if (await owesSetup()) navigate("/profile", { replace: true })
        else finish()
      },
    )
  }

  if (codeStep) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">
          This account uses two-step sign-in. Enter a code to finish.
        </p>
        <CodeForm onVerified={finish}>
          <button
            type="button"
            onClick={startOver}
            className="w-full text-sm text-muted hover:text-accent"
          >
            Use a different account
          </button>
        </CodeForm>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Email" name="email" type="email" autoComplete="email" />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
      />
      {form.widget}
      <Status error={form.error} />
      <button
        type="submit"
        className={BUTTON}
        disabled={form.busy || !form.captcha}
      >
        {form.busy ? "Signing in…" : "Sign in"}
      </button>
      <button
        type="button"
        onClick={onForgot}
        className="w-full text-sm text-muted hover:text-accent"
      >
        Forgot password?
      </button>
    </form>
  )
}

// Sign-up with CAPTCHA, disclaimer acceptance and the age gate (S4,
// S22, C2)
function RegisterForm() {
  const form = useAuthForm()
  const [accepted, setAccepted] = useState(false)
  const [oldEnough, setOldEnough] = useState(false)

  // Create the account; Supabase emails a verification link
  const submit = (event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    form.run(
      (captchaToken) =>
        authClient.signUp({
          email: data.get("email"),
          password: data.get("password"),
          options: {
            captchaToken,
            emailRedirectTo: `${location.origin}/auth/callback`,
            // Lets the first login create the profile (POST /me)
            data: {
              accepted_terms: true,
              terms_version: TERMS_VERSION,
              age_confirmed: MIN_AGE,
            },
          },
        }),
      // Same message whether or not the email was already registered
      () =>
        form.setNotice("Check your email for a link to verify your account."),
    )
  }

  return (
    <>
      <Notice text={form.notice} />
      {!form.notice && (
        <form onSubmit={submit} className="space-y-4">
          <Field label="Email" name="email" type="email" autoComplete="email" />
          <Field
            label="Password (at least 8 characters)"
            name="password"
            type="password"
            minLength={MIN_PASSWORD}
            autoComplete="new-password"
          />
          {/* Focusable so keyboard users can scroll the full text */}
          <div
            role="region"
            aria-label="Disclaimer and terms"
            // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-32 overflow-y-auto rounded border border-line
              p-3"
          >
            <DisclaimerText />
          </div>
          <TermsCheckbox checked={accepted} onChange={setAccepted} />
          <AgeCheckbox checked={oldEnough} onChange={setOldEnough} />
          {form.widget}
          <Status error={form.error} />
          <button
            type="submit"
            className={BUTTON}
            disabled={form.busy || !form.captcha || !accepted || !oldEnough}
          >
            {form.busy ? "Creating account…" : "Create account"}
          </button>
        </form>
      )}
    </>
  )
}

// Request a password-reset email
function ForgotForm({ onBack }) {
  const form = useAuthForm()

  // Ask Supabase to email a reset link to /reset-password
  const submit = (event) => {
    event.preventDefault()
    const email = new FormData(event.currentTarget).get("email")
    form.run(
      (captchaToken) =>
        authClient.resetPasswordForEmail(email, {
          captchaToken,
          redirectTo: `${location.origin}/reset-password`,
        }),
      // Shown even for unknown emails (no account probing)
      () =>
        form.setNotice(
          "If that email has an account, a reset link is on its way.",
        ),
    )
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {!form.notice && (
        <>
          <Field label="Email" name="email" type="email" autoComplete="email" />
          {form.widget}
        </>
      )}
      <Status error={form.error} />
      <Notice text={form.notice} />
      {!form.notice && (
        <button
          type="submit"
          className={BUTTON}
          disabled={form.busy || !form.captcha}
        >
          {form.busy ? "Sending…" : "Send reset link"}
        </button>
      )}
      <button
        type="button"
        onClick={onBack}
        className="w-full text-sm text-muted hover:text-accent"
      >
        Back to sign in
      </button>
    </form>
  )
}

// --- Modal ---

const TABS = ["login", "register"]
// The element id of a view's tab
const tabId = (view) => `auth-tab-${view}`

// The tab an arrow, Home or End key moves to, else null
function tabForKey(key, view) {
  if (key === "Home") return TABS[0]
  if (key === "End") return TABS.at(-1)
  const step = { ArrowLeft: -1, ArrowRight: 1 }[key]
  if (!step) return null
  return TABS[(TABS.indexOf(view) + step + TABS.length) % TABS.length]
}

// Tab button for Sign in / Register; only the selected one is a tab
// stop, and the arrow keys move between them
function Tab({ view, current, onSelect }) {
  const selected = view === current
  return (
    <button
      type="button"
      role="tab"
      id={tabId(view)}
      aria-selected={selected}
      aria-controls={selected ? "auth-panel" : undefined}
      tabIndex={selected ? 0 : -1}
      onKeyDown={(event) => {
        const next = tabForKey(event.key, view)
        if (!next) return
        event.preventDefault()
        document.getElementById(tabId(next)).focus()
        onSelect(next)
      }}
      onClick={() => onSelect(view)}
      className={`w-1/2 border-b-2 py-2 font-semibold transition-colors ${
        selected
          ? "border-line-strong text-ink-2"
          : "border-transparent text-muted hover:text-ink"
      }`}
    >
      {TITLES[view]}
    </button>
  )
}

// The modal; open while ?auth= names a view
export function AuthModal() {
  const [params, setParams] = useSearchParams()
  const view = params.get("auth")
  const open = AUTH_VIEWS.includes(view)
  const { session, signOut } = useAuth()
  // Held here so the modal knows a sign-in is half finished (M4).
  // Forgotten once that session ends
  const [codeStep, setCodeStep] = useState(false)
  if (codeStep && !session) setCodeStep(false)
  const tabbed = view !== "forgot" && !codeStep
  const endedId = useId()

  // Switch view (or close with null), keeping ?next=
  const show = (next) =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current)
        if (next) updated.set("auth", next)
        else {
          updated.delete("auth")
          updated.delete("next")
        }
        return updated
      },
      { replace: true },
    )

  // Leaving during the code step, by closing, Back or the address bar,
  // drops the half-finished sign-in
  useEffect(() => {
    if (!open && codeStep) signOut()
  }, [open, codeStep, signOut])

  return (
    <Modal
      open={open}
      onClose={() => show(null)}
      title={open ? TITLES[view] : ""}
      describedBy={endedId}
    >
      <SessionEnded id={endedId} />
      {tabbed && (
        <div role="tablist" className="mb-6 flex border-b border-line">
          <Tab view="login" current={view} onSelect={show} />
          <Tab view="register" current={view} onSelect={show} />
        </div>
      )}
      {TABS.includes(view) && (
        <div
          id="auth-panel"
          role={tabbed ? "tabpanel" : undefined}
          aria-labelledby={tabbed ? tabId(view) : undefined}
        >
          {view === "login" && (
            <LoginForm
              onForgot={() => show("forgot")}
              codeStep={codeStep}
              setCodeStep={setCodeStep}
            />
          )}
          {view === "register" && <RegisterForm />}
        </div>
      )}
      {view === "forgot" && <ForgotForm onBack={() => show("login")} />}
    </Modal>
  )
}
