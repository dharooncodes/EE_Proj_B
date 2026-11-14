// Author:      Wajid Ali Saleem Chaudhry
// Description: "Delete account" on the profile page (S21) — a dialog
//              that says plainly what goes and what stays, asks the
//              user to type "delete", and asks for the password again
//              (with the CAPTCHA) when the sign-in is not recent.

import { useId, useState } from "react"
import { useNavigate } from "react-router"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { Turnstile } from "../components/Turnstile.jsx"
import { authClient } from "../lib/authClient.js"
import { errorText } from "../lib/errors.js"
import { authErrorMessage, useAuth } from "./auth.js"
import { useDeleteAccount } from "./profile.js"

// What the user must type to enable the delete button
const CONFIRM_WORD = "delete"

const DANGER_BUTTON =
  "rounded-lg border border-danger px-4 py-2 text-sm font-bold " +
  "uppercase tracking-widest text-danger disabled:cursor-not-allowed " +
  "disabled:opacity-50"

const PLAIN_BUTTON =
  "rounded-lg border border-line-strong px-4 py-2 text-sm uppercase " +
  "tracking-widest hover:text-accent"

// What deleting removes and keeps, in plain words
function Consequences({ profile }) {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p>
        <strong className="text-ink">This can&apos;t be undone.</strong>{" "}
        We&apos;ll delete:
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>your profile and sign-in</li>
        <li>your case attempts and scores</li>
        <li>your notes</li>
        <li>your university membership and its history</li>
      </ul>
      <p>
        Cases you wrote and review notes you left stay, shown as written by
        &ldquo;Deleted user&rdquo;. Any other devices you&apos;re signed in on
        will be signed out.
      </p>
      {profile.role === "org_admin" && (
        <p>
          If you&apos;re your university&apos;s only org admin, it will have no
          admin until our team assigns a new one.
        </p>
      )}
    </div>
  )
}

// Password + CAPTCHA, shown when the API wants a fresh sign-in. Calls
// onConfirmed once Supabase accepts the password.
function Reauthenticate({ email, onConfirmed, onCancel }) {
  const passwordId = useId()
  const [password, setPassword] = useState("")
  const [captcha, setCaptcha] = useState(null)
  const [captchaKey, setCaptchaKey] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  // A token, or null when the check expired (it must be redone)
  const onToken = (token) => {
    setCaptcha(token)
    if (token === null) {
      setError("The human check expired. Please complete it again.")
    } else {
      setError(null)
    }
  }

  // Sign in again with the typed password; a fresh CAPTCHA each try
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    let failure
    try {
      const result = await authClient.signInWithPassword({
        email,
        password,
        options: { captchaToken: captcha },
      })
      failure = result.error
    } catch (thrown) {
      failure = thrown
    }
    setBusy(false)
    setCaptcha(null)
    setCaptchaKey((key) => key + 1)
    if (failure) setError(authErrorMessage(failure))
    else onConfirmed()
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        For your safety, enter your password again to delete your account.
      </p>
      <div>
        <label htmlFor={passwordId} className="mb-1 block text-sm text-muted">
          Password
        </label>
        <input
          id={passwordId}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      <Turnstile
        key={captchaKey}
        onToken={onToken}
        onError={() => setError(authErrorMessage({ code: "captcha_failed" }))}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || !captcha || !password}
          className={DANGER_BUTTON}
        >
          {busy ? "Checking…" : "Confirm and delete"}
        </button>
      </div>
    </form>
  )
}

// The confirm dialog: consequences, type "delete", then delete
function DeleteDialog({ profile, onClose }) {
  const navigate = useNavigate()
  const { endDeleted } = useAuth()
  const remove = useDeleteAccount()
  const [typed, setTyped] = useState("")
  const [reauth, setReauth] = useState(false)
  const inputId = useId()
  const ready = typed.trim().toLowerCase() === CONFIRM_WORD

  // Delete; a stale sign-in switches to the password step instead
  const deleteNow = () =>
    remove.mutate(undefined, {
      onSuccess: async () => {
        await endDeleted()
        navigate("/", { replace: true })
      },
      onError: (error) => {
        if (error.code === "REAUTH_REQUIRED") setReauth(true)
      },
    })

  if (reauth) {
    return (
      <Reauthenticate
        email={profile.email}
        onCancel={onClose}
        onConfirmed={() => {
          setReauth(false)
          deleteNow()
        }}
      />
    )
  }

  const failed = remove.isError && remove.error?.code !== "REAUTH_REQUIRED"
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) deleteNow()
      }}
      className="space-y-4"
    >
      <Consequences profile={profile} />
      <div>
        <label htmlFor={inputId} className="mb-1 block text-sm">
          Type <strong>{CONFIRM_WORD}</strong> to confirm
        </label>
        <input
          id={inputId}
          value={typed}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
          className={FIELD_CLASS}
        />
      </div>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {errorText(remove.error)}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className={PLAIN_BUTTON}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready || remove.isPending}
          className={DANGER_BUTTON}
        >
          {remove.isPending ? "Deleting…" : "Delete my account"}
        </button>
      </div>
    </form>
  )
}

// Profile section with the button that opens the dialog
export function DeleteAccount({ profile }) {
  const [open, setOpen] = useState(false)

  return (
    <section
      aria-labelledby="delete-heading"
      className="space-y-4 rounded-xl border border-danger/40 bg-panel p-6"
    >
      <h2 id="delete-heading" className="font-serif text-xl">
        Delete account
      </h2>
      <p className="text-sm text-muted">
        Permanently delete your account and your data.
      </p>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={DANGER_BUTTON}
      >
        Delete account
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Delete your account?"
      >
        <DeleteDialog profile={profile} onClose={() => setOpen(false)} />
      </Modal>
    </section>
  )
}
