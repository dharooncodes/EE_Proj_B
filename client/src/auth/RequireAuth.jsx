// Author:      Wajid Ali Saleem Chaudhry
// Description: Guard for player pages — needs a session, the second
//              sign-in step where it applies, and a profile; creates
//              the profile on first login.

import { useCallback, useEffect, useState } from "react"
import { Navigate, Outlet, useLocation } from "react-router"
import { AgeCheckbox, MIN_AGE } from "../components/AgeCheckbox.jsx"
import { DisclaimerText } from "../components/Disclaimer.jsx"
import { TERMS_VERSION } from "../content/legal.js"
import { TermsCheckbox } from "../components/TermsCheckbox.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { useAuth } from "./auth.js"
import { CodeGateContext } from "./codeGate.js"
import { needsCode } from "./mfa.js"
import { MfaChallenge, MfaSetupRequired } from "./MfaScreens.jsx"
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
          {["AGE_REQUIREMENT", "TERMS_CHANGED"].includes(error.code)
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

// The API's refusals that mean the second step is still to do
const MFA_CODES = ["MFA_REQUIRED", "MFA_SETUP_REQUIRED"]

// Holds the page back while the session still owes a code, such as
// after a reload part-way through signing in. Checked when the page
// changes or a code step on it closes, not on every new session:
// re-typing a password on a page must not unmount it.
function CodeGate({ children }) {
  const { pathname } = useLocation()
  const [owed, setOwed] = useState(null)
  const [asked, setAsked] = useState(0)
  // Ask again whether a code is owed (a code step on the page closed)
  const recheck = useCallback(() => setAsked((count) => count + 1), [])

  useEffect(() => {
    let live = true
    needsCode().then((answer) => live && setOwed(answer))
    return () => {
      live = false
    }
  }, [pathname, asked])

  if (owed === null) return <Loading />
  if (owed) return <MfaChallenge onVerified={() => setOwed(false)} />
  return <CodeGateContext value={recheck}>{children}</CodeGateContext>
}

// Profile gate: the page once a profile exists, else create one
function ProfileGate({ session }) {
  const profile = useProfile()
  const create = useCreateProfile()
  const missing = profile.error?.code === "PROFILE_REQUIRED"
  // Ticked both boxes at sign-up, on the current terms: no need to ask
  // again. A refusal falls back to the screen, which says why.
  const signUp = session.user.user_metadata ?? {}
  const refused = ["AGE_REQUIREMENT", "TERMS_CHANGED"].includes(
    create.error?.code,
  )
  const autoCreate =
    missing &&
    !refused &&
    signUp.accepted_terms === true &&
    signUp.terms_version === TERMS_VERSION &&
    signUp.age_confirmed >= MIN_AGE

  const { mutate, isIdle } = create
  useEffect(() => {
    if (autoCreate && isIdle) mutate()
  }, [autoCreate, isIdle, mutate])

  // The API's second-step refusal (M4) is remembered: a refetch blanks
  // the error for a moment, which would restart the setup screen
  const [owed, setOwed] = useState(null)
  const refusal = profile.error?.code
  if (MFA_CODES.includes(refusal) && refusal !== owed) setOwed(refusal)

  // Any other failure (say, offline) falls through to "try again"
  const waiting = !profile.error || MFA_CODES.includes(refusal)

  if (profile.data) return <Outlet />
  if (waiting && owed === "MFA_REQUIRED") {
    return <MfaChallenge onVerified={() => profile.refetch()} />
  }
  if (waiting && owed === "MFA_SETUP_REQUIRED") {
    return <MfaSetupRequired onDone={() => profile.refetch()} />
  }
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
  return (
    <CodeGate>
      <ProfileGate session={session} />
    </CodeGate>
  )
}
