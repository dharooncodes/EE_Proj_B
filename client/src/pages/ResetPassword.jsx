// Author:      Wajid Ali Saleem Chaudhry
// Description: Choose a new password after following the reset email
//              link (the link signs the player in for this one step).

import { useEffect, useId, useState } from "react"
import { Link, useNavigate } from "react-router"
import {
  MIN_PASSWORD,
  authErrorMessage,
  signOutOthers,
  useAuth,
} from "../auth/auth.js"
import { CodeForm } from "../auth/CodeForm.jsx"
import { fromResetLink, needsCode } from "../auth/mfa.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Loading } from "../components/Loading.jsx"
import { authClient } from "../lib/authClient.js"

// Signed in, but not by a recent reset link: say where to go instead
function NotFromLink() {
  return (
    <section className="m-auto max-w-md space-y-4 p-6 text-center">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        Open your reset link
      </h1>
      <p className="text-muted">
        This page only works from a new password reset email. If you know your
        current password, change it on your profile. If you don&apos;t, sign out
        and choose &ldquo;Forgot password&rdquo;.
      </p>
      <Link
        to="/profile"
        className="font-semibold uppercase tracking-wider text-accent
          hover:underline"
      >
        Go to your profile
      </Link>
    </section>
  )
}

// New-password form, or a message when no reset link opened it
export function ResetPassword() {
  const { ready, session } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [codeStep, setCodeStep] = useState(null) // null = not known yet
  const [allowed, setAllowed] = useState(false) // opened by a reset link
  const [saved, setSaved] = useState(false) // only sign-out left to do
  const id = useId()
  const userId = session?.user.id

  // With two-step sign-in, the emailed link alone can't change the
  // password: ask for the code first (M4)
  useEffect(() => {
    let live = true
    if (userId) {
      Promise.all([fromResetLink(), needsCode()]).then(([linked, owed]) => {
        if (!live) return
        setAllowed(linked)
        setCodeStep(owed)
      })
    }
    return () => {
      live = false
    }
  }, [userId])

  if (!ready) return <Loading />
  if (!session) {
    return (
      <section className="m-auto max-w-md space-y-4 p-6 text-center">
        <h1 className="font-serif text-2xl uppercase tracking-wide">
          Link expired
        </h1>
        <p className="text-muted">
          This reset link has expired or was opened in another browser.
        </p>
        <Link
          to="/?auth=forgot"
          className="font-semibold uppercase tracking-wider text-accent
            hover:underline"
        >
          Send a new link
        </Link>
      </section>
    )
  }

  // No form until we know, or a quick submit would be refused
  if (codeStep === null) return <Loading />
  if (!allowed) return <NotFromLink />

  if (codeStep) {
    return (
      <section className="m-auto w-full max-w-md space-y-4 p-6">
        <h1 className="font-serif text-2xl uppercase tracking-wide">
          Choose a new password
        </h1>
        <CodeForm onVerified={() => setCodeStep(false)} />
      </section>
    )
  }

  // Set the new password (once) and end every other session, as
  // ChangePassword does; resolves to the error, thrown ones included
  const save = async (password) => {
    try {
      if (!saved) {
        const { error: failure } = await authClient.updateUser({ password })
        if (failure) return failure
        setSaved(true)
      }
      return await signOutOthers()
    } catch (thrown) {
      return thrown
    }
  }

  // Save the new password, then carry on to the game
  const submit = async (event) => {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password")
    setBusy(true)
    setError(null)
    const failure = await save(password)
    setBusy(false)
    // Another tab replaced the reset link's session with a normal one
    if (failure?.code === "current_password_required") setAllowed(false)
    else if (failure) setError(authErrorMessage(failure))
    else navigate("/disciplines", { replace: true })
  }

  return (
    <form onSubmit={submit} className="m-auto w-full max-w-md space-y-4 p-6">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        Choose a new password
      </h1>
      {!saved && (
        <div>
          <label htmlFor={id} className="mb-1 block text-sm text-muted">
            New password (at least 8 characters)
          </label>
          <input
            id={id}
            name="password"
            type="password"
            required
            minLength={MIN_PASSWORD}
            autoComplete="new-password"
            className={FIELD_CLASS}
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded bg-accent py-2 font-semibold uppercase
          tracking-wider text-on-accent disabled:opacity-50"
      >
        {busy ? "Saving…" : saved ? "Sign out other devices" : "Save password"}
      </button>
      {saved && (
        <Link
          to="/disciplines"
          replace
          className="inline-flex min-h-6 items-center text-sm text-muted
            underline hover:text-accent"
        >
          Continue anyway
        </Link>
      )}
    </form>
  )
}
