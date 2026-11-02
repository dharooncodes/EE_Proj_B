// Author:      Wajid Ali Saleem Chaudhry
// Description: What a reviewer can do with a case: approve it, send
//              it back with a note, or unpublish it. Used by the queue
//              and the preview; the server checks every move (S12).

import { useId, useState } from "react"
import { useProfile } from "../auth/profile.js"
import { useChangeStatus } from "../author/authorApi.js"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { ApiError } from "../lib/api.js"
import { hasRole, REVIEW_ROLES } from "../lib/roles.js"

const BUTTON =
  "rounded px-3 py-1.5 text-xs font-semibold uppercase tracking-wider " +
  "disabled:opacity-50"

// Dialog asking the reviewer what the author should change
function SendBackDialog({ open, title, onSend, onCancel }) {
  const [note, setNote] = useState("")
  const noteId = useId()

  // Send the trimmed note; the button stays off until there is one
  const submit = (event) => {
    event.preventDefault()
    onSend(note.trim())
    setNote("")
  }

  return (
    <Modal open={open} onClose={onCancel} title={`Send back “${title}”`}>
      <form onSubmit={submit} className="space-y-4">
        <label htmlFor={noteId} className="block text-sm font-semibold">
          What should the author change?
        </label>
        <textarea
          id={noteId}
          value={note}
          maxLength={2000}
          rows={4}
          onChange={(event) => setNote(event.target.value)}
          className={FIELD_CLASS}
        />
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className={`${BUTTON} border border-line hover:text-accent`}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!note.trim()}
            className={`${BUTTON} bg-accent text-on-accent`}
          >
            Send back
          </button>
        </div>
      </form>
    </Modal>
  )
}

// Review buttons for one case ({id, title, status, visibility}); an
// org admin can't publish to the public library, so they're told so
export function ReviewActions({ caseInfo }) {
  const { data: profile } = useProfile()
  const change = useChangeStatus(caseInfo.id)
  const [dialog, setDialog] = useState(null) // "send-back" / "unpublish"

  if (!hasRole(profile.role, REVIEW_ROLES)) return null
  const canPublish =
    profile.role === "admin" || caseInfo.visibility !== "public"

  // Move the case, closing any dialog
  const moveTo = (to, note = null) => {
    setDialog(null)
    change.mutate({ to, note })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {caseInfo.status === "in_review" && (
        <>
          {canPublish ? (
            <button
              type="button"
              onClick={() => moveTo("published")}
              disabled={change.isPending}
              className={`${BUTTON} bg-accent text-on-accent`}
            >
              Approve
            </button>
          ) : (
            <span className="text-xs text-muted">
              Public case: an internal admin publishes it
            </span>
          )}
          <button
            type="button"
            onClick={() => setDialog("send-back")}
            disabled={change.isPending}
            className={`${BUTTON} border border-line hover:text-accent`}
          >
            Send back
          </button>
        </>
      )}
      {caseInfo.status === "published" && (
        <button
          type="button"
          onClick={() => setDialog("unpublish")}
          disabled={change.isPending}
          className={`${BUTTON} border border-danger text-danger`}
        >
          Unpublish
        </button>
      )}
      {change.isError && (
        <p role="alert" className="w-full text-sm text-danger">
          {change.error instanceof ApiError && change.error.status < 500
            ? change.error.message
            : "Something went wrong. Please try again."}
        </p>
      )}

      <SendBackDialog
        open={dialog === "send-back"}
        title={caseInfo.title}
        onSend={(note) => moveTo("draft", note)}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === "unpublish"}
        title={`Unpublish “${caseInfo.title}”?`}
        confirmLabel="Unpublish"
        onConfirm={() => moveTo("draft")}
        onCancel={() => setDialog(null)}
      >
        Players stop seeing it straight away; anyone part-way through can resume
        once it is published again. It goes back to draft so it can be edited.
      </ConfirmDialog>
    </div>
  )
}
