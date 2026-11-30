// Author:      Wajid Ali Saleem Chaudhry
// Description: Full-page second-step screens (M4) shown in place of a
//              guarded page: enter a code, or set up an authenticator.

import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { useAuth } from "./auth.js"
import { CodeForm } from "./CodeForm.jsx"
import { MfaSetup } from "./MfaSetup.jsx"

// Title, explanation, the step itself and a way out
function Screen({ title, intro, children }) {
  const { signOut } = useAuth()
  return (
    <section className="m-auto w-full max-w-md space-y-4 p-6">
      <h1 className="font-serif text-2xl uppercase tracking-wide">{title}</h1>
      <p className="text-sm text-muted">{intro}</p>
      {children}
      <button type="button" onClick={signOut} className={SECONDARY_BUTTON}>
        Sign out
      </button>
    </section>
  )
}

// For an enrolled account whose session has not given a code yet
export function MfaChallenge({ onVerified }) {
  return (
    <Screen
      title="Two-step sign-in"
      intro="Enter a code to finish signing in. Lost your device? Ask the
        Diagnosis Unknown team to reset two-step sign-in."
    >
      <CodeForm onVerified={onVerified} />
    </Screen>
  )
}

// For an admin with no authenticator yet
export function MfaSetupRequired({ onDone }) {
  return (
    <Screen
      title="Set up two-step sign-in"
      intro="Admin accounts must use a second step, because they can see
        every user. This takes about a minute."
    >
      <MfaSetup onDone={onDone} />
    </Screen>
  )
}
