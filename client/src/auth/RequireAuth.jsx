// Author:      Wajid Ali Saleem Chaudhry
// Description: Guard for player pages — needs a session and a
//              profile; creates the profile on first login.

import { useEffect, useId, useState } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { DisclaimerText } from "../components/Disclaimer.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { useAuth } from "./auth.js"
import { useCreateProfile, useProfile } from "./profile.js"

// Accept-the-terms screen, for accounts whose sign-up did not record
// acceptance (S22)
function AcceptTerms({ onAccept, busy, failed }) {
  const [checked, setChecked] = useState(false)
  const id = useId()

  return (
    <section className="m-auto w-full max-w-md space-y-4 p-6">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        Before you start
      </h1>
      <DisclaimerText />
      <div className="flex items-start gap-2 text-sm">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
          className="mt-1 accent-accent"
        />
        <label htmlFor={id}>
          I have read and accept the disclaimer and terms of use.
        </label>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Could not save that. Please try again.
        </p>
      )}
      <button
        type="button"
        disabled={!checked || busy}
        onClick={onAccept}
        className="w-full rounded bg-accent py-2 font-semibold uppercase
          tracking-wider text-on-accent disabled:opacity-50"
      >
        Continue
      </button>
    </section>
  )
}

// Profile gate: the page once a profile exists, else create one
function ProfileGate({ session }) {
  const profile = useProfile()
  const create = useCreateProfile()
  const missing = profile.error?.code === "PROFILE_REQUIRED"
  // Ticked the box at sign-up: no need to ask again
  const acceptedAtSignUp = session.user.user_metadata?.accepted_terms
  const autoCreate = missing && acceptedAtSignUp === true

  const { mutate, isIdle } = create
  useEffect(() => {
    if (autoCreate && isIdle) mutate()
  }, [autoCreate, isIdle, mutate])

  if (profile.data) return <Outlet />
  if (missing && !autoCreate) {
    return (
      <AcceptTerms
        onAccept={() => create.mutate()}
        busy={create.isPending}
        failed={create.isError}
      />
    )
  }
  if (create.isError || (profile.isError && !missing)) {
    return (
      <LoadError
        message="Could not load your profile."
        onRetry={() => (create.isError ? create.mutate() : profile.refetch())}
      />
    )
  }
  return <Loading />
}

// Send signed-out visitors to the sign-in modal, then back here
export function RequireAuth() {
  const { ready, session } = useAuth()
  const location = useLocation()

  if (!ready) return <Loading />
  if (!session) {
    const next = location.pathname + location.search
    const to = `/?auth=login&next=${encodeURIComponent(next)}`
    return <Navigate to={to} replace />
  }
  return <ProfileGate session={session} />
}
