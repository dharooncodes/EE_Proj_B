// Author:      Wajid Ali Saleem Chaudhry
// Description: Choose a new password after following the reset email
//              link (the link signs the player in for this one step).

import { useId, useState } from "react"
import { Link, useNavigate } from "react-router"
import { authErrorMessage, useAuth } from "../auth/auth.js"
import { Loading } from "../components/Loading.jsx"
import { authClient } from "../lib/authClient.js"

const MIN_PASSWORD = 8 // matches supabase/config.toml

// New-password form, or a dead-link message without a session
export function ResetPassword() {
  const { ready, session } = useAuth()
  const navigate = useNavigate()
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const id = useId()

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

  // Save the new password, then carry on to the game
  const submit = async (event) => {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password")
    setBusy(true)
    const { error: failure } = await authClient.updateUser({ password })
    setBusy(false)
    if (failure) setError(authErrorMessage(failure))
    else navigate("/disciplines", { replace: true })
  }

  return (
    <form onSubmit={submit} className="m-auto w-full max-w-md space-y-4 p-6">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        Choose a new password
      </h1>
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
          className="w-full rounded border border-line bg-field p-2
            text-ink outline-none focus:border-accent"
        />
      </div>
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
        {busy ? "Saving…" : "Save password"}
      </button>
    </form>
  )
}
