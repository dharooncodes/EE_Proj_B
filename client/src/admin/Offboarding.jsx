// Author:      Wajid Ali Saleem Chaudhry
// Description: University offboarding in the command centre (H2) —
//              download the university's export, then delete it with
//              its cases and members after typing its exact name. Both
//              ask for the password when the sign-in is not recent.

import { useId, useState } from "react"
import { useProfile } from "../auth/profile.js"
import { PasswordDialog } from "../auth/PasswordDialog.jsx"
import { Reauthenticate } from "../auth/Reauthenticate.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { api } from "../lib/api.js"
import { orgExportFileName, saveBlob } from "../lib/download.js"
import { errorText } from "../lib/errors.js"
import { useDeleteOrg } from "./adminApi.js"

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`
const DANGER = `${BUTTON} border border-danger text-danger`

// What deleting removes, in plain words, and the export reminder
function Consequences({ org }) {
  return (
    <div className="space-y-3 text-sm text-muted">
      <p>
        <strong className="text-ink">This can&apos;t be undone.</strong>{" "}
        We&apos;ll delete:
      </p>
      <ul className="list-disc space-y-1 pl-5">
        <li>
          {org.memberCount === 1
            ? "the 1 member account, with its attempts and notes"
            : `all ${org.memberCount} member accounts, with their ` +
              "attempts and notes"}
        </li>
        <li>every case the university wrote, and all attempts on them</li>
        <li>the university and its join code</li>
      </ul>
      <p>Download the export first if the university hasn&apos;t had it.</p>
    </div>
  )
}

// Type the name, then delete; a stale sign-in asks for the password
function DeleteDialog({ org, onClose, onDeleted }) {
  const { data: profile } = useProfile()
  const remove = useDeleteOrg()
  const [typed, setTyped] = useState("")
  const [reauth, setReauth] = useState(false)
  const inputId = useId()
  const ready = typed.trim() === org.name

  // Delete; a stale sign-in switches to the password step instead
  const deleteNow = () =>
    remove.mutate(
      { orgId: org.id, confirmName: typed },
      {
        onSuccess: (summary) => onDeleted(summary),
        onError: (error) => {
          if (error.code === "REAUTH_REQUIRED") setReauth(true)
        },
      },
    )

  if (reauth) {
    return (
      <Reauthenticate
        email={profile.email}
        purpose={`delete ${org.name}`}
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
      <Consequences org={org} />
      <div>
        <label htmlFor={inputId} className="mb-1 block text-sm">
          Type <strong>{org.name}</strong> to confirm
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
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready || remove.isPending}
          className={DANGER}
        >
          {remove.isPending ? "Deleting…" : "Delete university"}
        </button>
      </div>
    </form>
  )
}

// Export and Delete buttons for one university's row
export function OrgActions({ org, onDeleted }) {
  const [deleting, setDeleting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState(null)
  const [reauth, setReauth] = useState(false)

  // Save the export as a file; a stale sign-in asks for the password
  const download = async () => {
    if (exporting) return
    setExporting(true)
    setError(null)
    try {
      const blob = await api(`/admin/orgs/${org.id}/export`, { as: "blob" })
      saveBlob(blob, orgExportFileName(org.id))
    } catch (failure) {
      if (failure.code === "REAUTH_REQUIRED") setReauth(true)
      else setError(errorText(failure))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button
        type="button"
        onClick={download}
        // Not disabled: that would drop the keyboard focus
        aria-disabled={exporting}
        aria-label={`Export ${org.name}`}
        className={`${SECONDARY} aria-disabled:opacity-50`}
      >
        {exporting ? "Exporting…" : "Export"}
      </button>
      <button
        type="button"
        onClick={() => setDeleting(true)}
        aria-label={`Delete ${org.name}`}
        className={DANGER}
      >
        Delete
      </button>
      {error && (
        <p role="alert" className="w-full text-right text-xs text-danger">
          {error}
        </p>
      )}
      <PasswordDialog
        open={reauth}
        purpose={`export ${org.name}`}
        confirmLabel="Confirm and export"
        onClose={() => setReauth(false)}
        onConfirmed={() => {
          setReauth(false)
          download()
        }}
      />
      <Modal
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete ${org.name}?`}
      >
        {deleting && (
          <DeleteDialog
            org={org}
            onClose={() => setDeleting(false)}
            onDeleted={(summary) => {
              setDeleting(false)
              onDeleted(summary)
            }}
          />
        )}
      </Modal>
    </div>
  )
}
