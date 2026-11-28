// Author:      Wajid Ali Saleem Chaudhry
// Description: Guard for player pages — needs a session and a
//              profile; creates the profile on first login.

import { useEffect, useState } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { AgeCheckbox, MIN_AGE } from "../components/AgeCheckbox.jsx"
import { DisclaimerText } from "../components/Disclaimer.jsx"
import { TermsCheckbox } from "../components/TermsCheckbox.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { useAuth } from "./auth.js"
import { useCreateProfile, useProfile } from "./profile.js"

// Accept-the-terms screen, for accounts whose sign-up did not record
// acceptance (S22) or the age confirmation (C2). error = why the last
// try failed.
function AcceptTerms({ onAccept, busy, error }) {
  const [checked, setChecked] = useState(false)
  const [oldEnough, setOldEnough] = useState(false)

  return (
    <section className="m-auto w-full max-w-md space-y-4 p-6">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        Before you start
      </h1>
      <DisclaimerText />
      <TermsCheckbox checked={checked} onChange={setChecked} />
      <AgeCheckbox checked={oldEnough} onChange={setOldEnough} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error.code === "AGE_REQUIREMENT"
            ? error.message
            : "Could not save that. Please try again."}
        </p>
      )}
      <button
        type="button"
        disabled={!checked || !oldEnough || busy}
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
  // Ticked both boxes at sign-up: no need to ask again. An age refusal
  // falls back to the screen, which says why.
  const signUp = session.user.user_metadata ?? {}
  const ageRefused = create.error?.code === "AGE_REQUIREMENT"
  const autoCreate =
    missing &&
    !ageRefused &&
    signUp.accepted_terms === true &&
    signUp.age_confirmed >= MIN_AGE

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
        error={create.error}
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
