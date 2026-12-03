// Author:      Wajid Ali Saleem Chaudhry
// Description: The command centre's reset of someone's two-step
//              sign-in (M4): confirm in a dialog, with the password
//              again when the sign-in is not recent.

import { useState } from "react"
import { useProfile } from "../auth/profile.js"
import { Reauthenticate } from "../auth/Reauthenticate.jsx"
import { Modal } from "../components/Modal.jsx"
import { errorText } from "../lib/errors.js"
import { useResetMfa } from "./adminApi.js"

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`
const DANGER = `${BUTTON} border border-danger text-danger`

// What the reset does, then the reset; a stale sign-in asks first
function ResetDialog({ user, label, onClose, onReset }) {
  const { data: profile } = useProfile()
  const reset = useResetMfa()
  const [reauth, setReauth] = useState(false)

  // Reset; a stale sign-in switches to the password step instead
  const resetNow = () =>
    reset.mutate(user.id, {
      onSuccess: onReset,
      onError: (error) => {
        if (error.code === "REAUTH_REQUIRED") setReauth(true)
      },
    })

  if (reauth) {
    return (
      <Reauthenticate
        email={profile.email}
        purpose={`reset two-step sign-in for ${label}`}
        confirmLabel="Confirm and reset"
        onCancel={onClose}
        onConfirmed={() => {
          setReauth(false)
          resetNow()
        }}
      />
    )
  }

  const failed = reset.isError && reset.error?.code !== "REAUTH_REQUIRED"
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <strong>Check it is really them first</strong>, for example by phone or
        in person. An email asking for this isn&apos;t enough.
      </p>
      <p className="text-sm text-muted">
        All their authenticators are removed and they are signed out on every
        device, which can take up to an hour. Their password alone will sign
        them in until they set up again.
        {user.role === "admin" &&
          " As an admin, they lose admin access at once until they set up " +
            "again."}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {errorText(reset.error)}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
        <button
          type="button"
          onClick={resetNow}
          disabled={reset.isPending}
          className={DANGER}
        >
          {reset.isPending ? "Resetting…" : "Reset two-step sign-in"}
        </button>
      </div>
    </div>
  )
}

// The row's Reset button and its dialog; onReset runs once it is done
export function ResetTwoStep({ user, label, onReset }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Reset two-step sign-in for ${label}`}
        className={DANGER}
      >
        Reset
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Reset two-step sign-in for ${label}?`}
      >
        {open && (
          <ResetDialog
            user={user}
            label={label}
            onClose={() => setOpen(false)}
            onReset={() => {
              setOpen(false)
              onReset(label)
            }}
          />
        )}
      </Modal>
    </>
  )
}
