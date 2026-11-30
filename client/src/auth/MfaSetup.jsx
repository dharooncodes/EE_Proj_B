// Author:      Wajid Ali Saleem Chaudhry
// Description: Add an authenticator app (M4) — a QR code, the same key
//              to type by hand, then a code to prove it worked.

import { useCallback, useEffect, useId, useRef, useState } from "react"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { authClient } from "../lib/authClient.js"
import { authErrorMessage } from "./auth.js"
import { CodeField } from "./CodeField.jsx"
import { enrollTotp } from "./mfa.js"
import { CODE_LENGTH, useCode } from "./useCode.js"

// The key in groups of four, which is easier to type
const grouped = (secret) => secret.match(/.{1,4}/g).join(" ")

// Enrol on mount; onDone after the first code is accepted. onCancel
// (optional) adds a Cancel button that drops the unfinished enrolment.
export function MfaSetup({ onDone, onCancel }) {
  const [factor, setFactor] = useState(null)
  const [failure, setFailure] = useState(null)
  const started = useRef(false)
  const form = useCode(onDone)
  const errorId = useId()

  // Ask Supabase for a new key and its QR code
  const start = useCallback(async () => {
    setFailure(null)
    try {
      setFactor(await enrollTotp())
    } catch (error) {
      setFailure(authErrorMessage(error))
    }
  }, [])

  // Once only, even when React runs effects twice in development
  useEffect(() => {
    if (started.current) return
    started.current = true
    start()
  }, [start])

  // Drop the unfinished enrolment; the next one clears it if this fails
  const cancel = async () => {
    if (factor) {
      try {
        await authClient.mfa.unenroll({ factorId: factor.id })
      } catch {
        // Nothing to tell the user
      }
    }
    onCancel()
  }

  const cancelButton = onCancel && (
    <button type="button" onClick={cancel} className={SECONDARY_BUTTON}>
      Cancel
    </button>
  )

  if (failure) {
    return (
      <div className="space-y-3">
        <LoadError message={failure} onRetry={start} />
        {cancelButton}
      </div>
    )
  }
  if (!factor) return <Loading />

  // Send the first code from the app
  const submit = (event) => {
    event.preventDefault()
    form.check(factor.id)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        Scan this with an authenticator app (for example Google Authenticator,
        Microsoft Authenticator or 1Password), then type the code it shows. If
        you scanned a code here before without finishing, delete that entry from
        the app first.
      </p>
      {/* White in both themes: cameras need the contrast */}
      <img
        src={factor.totp.qr_code}
        alt="QR code for your authenticator app"
        className="h-48 w-48 rounded bg-white p-2"
      />
      <p className="text-sm text-muted">
        Can&apos;t scan it? Enter this key in the app instead:
        <code
          data-testid="totp-secret"
          className="mt-1 block break-all font-mono text-ink"
        >
          {grouped(factor.totp.secret)}
        </code>
      </p>
      <CodeField
        value={form.code}
        onChange={form.setCode}
        errorId={form.error ? errorId : undefined}
      />
      {form.error && (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {form.error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={form.busy || form.code.length < CODE_LENGTH}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-bold
            uppercase tracking-widest text-on-accent disabled:opacity-50"
        >
          {form.busy ? "Checking…" : "Turn on two-step sign-in"}
        </button>
        {cancelButton}
      </div>
    </form>
  )
}
