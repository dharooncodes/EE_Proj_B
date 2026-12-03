// Author:      Wajid Ali Saleem Chaudhry
// Description: Profile section for two-step sign-in (M4) — the
//              account's authenticators, adding one and removing one.

import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { useLocation } from "react-router"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { authErrorMessage } from "./auth.js"
import { useRecheckOnLeave } from "./codeGate.js"
import { CodeForm } from "./CodeForm.jsx"
import { FACTORS_KEY, needsCode, removeFactor, useFactors } from "./mfa.js"
import { MfaSetup } from "./MfaSetup.jsx"
import { PROFILE_KEY } from "./profile.js"

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" })

// What the section adds for this role
const ADVICE = {
  admin: "Admin accounts must keep at least one authenticator.",
  org_admin:
    "Recommended for university admins, because you can manage your " +
    "students' accounts.",
}

// One authenticator with its Remove button
function FactorRow({ factor, locked, onRemove }) {
  const added = DATE.format(new Date(factor.created_at))
  return (
    <li className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-sm">
        <strong>{factor.friendly_name}</strong>
        <span className="text-muted"> · added {added}</span>
      </span>
      <button
        type="button"
        onClick={() => onRemove(factor)}
        disabled={locked}
        aria-label={`Remove ${factor.friendly_name}`}
        className="rounded-lg border border-danger px-4 py-2 text-sm
          font-semibold uppercase tracking-wider text-danger
          disabled:cursor-not-allowed disabled:opacity-50"
      >
        Remove
      </button>
    </li>
  )
}

// "Two-step sign-in": the list, adding and removing
export function TwoStepSection({ profile }) {
  const factors = useFactors()
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState(null)
  useRecheckOnLeave(verifying)
  const section = useRef(null)
  const { hash } = useLocation()

  // A link to #two-step lands here (focus also scrolls to it)
  useEffect(() => {
    if (hash === "#two-step") section.current.focus()
  }, [hash])

  // Fetch the list again after a change
  const reload = () => queryClient.invalidateQueries({ queryKey: FACTORS_KEY })

  // The profile says whether two-step is set up (the /org callout)
  const reloadProfile = () =>
    queryClient.invalidateQueries({ queryKey: PROFILE_KEY })

  // The first code was accepted: close the setup panel
  const added = () => {
    setAdding(false)
    setMessage(
      "Authenticator added. You'll be asked for a code when you sign in.",
    )
    reload()
    reloadProfile()
  }

  // Remove the confirmed one. Removing the authenticator this session
  // used drops it back a step, so ask for a code from another.
  const confirmRemove = async () => {
    const factor = removing
    setRemoving(null)
    setError(null)
    setMessage("")
    try {
      await removeFactor(factor.id)
      setMessage(`Removed ${factor.friendly_name}.`)
    } catch (failure) {
      setError(authErrorMessage(failure))
    }
    // Even after a failure: the removal itself may have gone through
    await reload()
    const owesCode = await needsCode()
    setVerifying(owesCode)
    // While a code is owed GET /me is refused; nothing changed anyway
    if (!owesCode) reloadProfile()
  }

  // Open the setup panel
  const add = () => {
    setMessage("")
    setError(null)
    setAdding(true)
  }

  const list = factors.data ?? []
  const lastAdmin = profile.role === "admin" && list.length === 1

  return (
    <section
      id="two-step"
      ref={section}
      tabIndex={-1}
      aria-labelledby="two-step-heading"
      className="space-y-4 rounded-2xl border border-line bg-panel p-6"
    >
      <h2 id="two-step-heading" className="font-serif text-2xl font-bold">
        Two-step sign-in
      </h2>
      <p className="text-sm text-muted">
        Ask for a code from an authenticator app as well as your password.
        {ADVICE[profile.role] && ` ${ADVICE[profile.role]}`}
      </p>
      {factors.isPending && <Loading />}
      {factors.isError && (
        <LoadError
          message="Could not load your authenticators."
          onRetry={() => factors.refetch()}
        />
      )}
      {list.length > 0 && (
        <ul className="space-y-3">
          {list.map((factor) => (
            <FactorRow
              key={factor.id}
              factor={factor}
              locked={lastAdmin}
              onRemove={setRemoving}
            />
          ))}
        </ul>
      )}
      {list.length === 1 && (
        <p className="text-sm text-muted">
          Add a second authenticator on another device, so losing one
          doesn&apos;t lock you out.
        </p>
      )}
      {verifying && (
        <>
          <p className="text-sm">
            That was the authenticator you signed in with. Enter a code from
            another one to carry on.
          </p>
          <CodeForm onVerified={() => setVerifying(false)} />
        </>
      )}
      {adding && <MfaSetup onDone={added} onCancel={() => setAdding(false)} />}
      {!adding && !verifying && factors.isSuccess && (
        <button type="button" onClick={add} className={SECONDARY_BUTTON}>
          Add an authenticator
        </button>
      )}
      <p role="status" className="text-sm text-muted">
        {message}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.friendly_name ?? "authenticator"}?`}
        confirmLabel="Remove"
        onConfirm={confirmRemove}
        onCancel={() => setRemoving(null)}
      >
        {list.length === 1
          ? "This turns two-step sign-in off. Your password alone will " +
            "sign you in."
          : "Codes from it will stop working."}
      </ConfirmDialog>
    </section>
  )
}
