// Author:      Wajid Ali Saleem Chaudhry
// Description: What a reviewer can do with a case: approve it, send
//              it back with a note, approve it for the public library
//              (H4) or unpublish it. Used by the queue and the preview;
//              the server checks every move (S12).

import { useId, useState } from "react"
import { Link } from "react-router"
import { useKept } from "../auth/useKept.js"
import { useProfile } from "../auth/profile.js"
import { useChangeStatus, useGivePublicConsent } from "../author/authorApi.js"
import { AttestDialog } from "../components/AttestDialog.jsx"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { errorText } from "../lib/errors.js"
import { hasRole, REVIEW_ROLES } from "../lib/roles.js"

// What the university admin agrees to when sharing a case publicly
export const LICENCE_TEXT =
  "Our university agrees to share this version of the case in the " +
  "public library under the content licence in the university data " +
  "processing agreement."

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"

// Dialog asking the reviewer what the author should change. The note is
// kept until onSend(note) resolves to true, so a failed request or
// signing in again never loses it.
function SendBackDialog({
  open,
  caseId,
  title,
  sending,
  error,
  onSend,
  onClose,
}) {
  const [note, setNote] = useKept(`send-back:${caseId}`, "")
  const noteId = useId()
  const tried = sending || Boolean(error)
  // Sending again would name the same old version, so it can't work
  const outdated = error?.code === "EDIT_CONFLICT"

  // Send the trimmed note; the button stays off until there is one
  const submit = async (event) => {
    event.preventDefault()
    if (sending || outdated) return
    if (await onSend(note.trim())) setNote("")
  }

  // Cancelling before sending gives the note up; after trying to send,
  // it stays for the next time the dialog opens
  const close = () => {
    if (!tried) setNote("")
    onClose()
  }

  return (
    <Modal open={open} onClose={close} title={`Send back “${title}”`}>
      <form onSubmit={submit} className="space-y-4">
        <label htmlFor={noteId} className="block text-sm font-semibold">
          What should the author change?
        </label>
        <textarea
          id={noteId}
          value={note}
          maxLength={2000}
          rows={4}
          readOnly={sending}
          onChange={(event) => setNote(event.target.value)}
          className={FIELD_CLASS}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {errorText(error)}{" "}
            {outdated &&
              "Read the latest version in the case's preview first. "}
            Your note is kept if you close this.
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={close}
            className={`${BUTTON} border border-line hover:text-accent`}
          >
            {tried ? "Close" : "Cancel"}
          </button>
          <button
            type="submit"
            disabled={!note.trim()}
            // Not disabled after sending: that would drop the focus
            aria-disabled={sending || outdated}
            className={`${BUTTON} bg-accent text-on-accent
              aria-disabled:opacity-50`}
          >
            {sending ? "Sending…" : "Send back"}
          </button>
        </div>
      </form>
    </Modal>
  )
}

// Who acts next on an in-review public case: the university admin
// approves sharing it (H4), then an internal admin publishes it
function publicStep(caseInfo, role) {
  if (caseInfo.visibility !== "public") return null
  const waiting = caseInfo.needsPublicConsent && !caseInfo.publicConsentAt
  if (role === "admin") {
    return waiting ? "Waiting for the university to approve sharing" : null
  }
  return waiting
    ? "consent"
    : "Approved for public: an internal admin publishes it"
}

// Review buttons for one case ({id, version, title, status,
// visibility, needsPublicConsent, publicConsentAt}); a public case shows whose
// turn it is instead of Approve when the viewer can't publish it.
// canApprove: the whole case is on screen, so approving it is honest;
// without it, a link to the preview takes the approve buttons' place.
export function ReviewActions({ caseInfo, canApprove = false }) {
  const { data: profile } = useProfile()
  const change = useChangeStatus(caseInfo.id)
  const consent = useGivePublicConsent(caseInfo.id)
  // "approve" / "send-back" / "unpublish" / "consent"
  const [dialog, setDialog] = useState(null)
  // The version on screen when the dialog opened: what is being
  // approved, even if a newer one loads behind the dialog
  const [seen, setSeen] = useState(null)

  if (!hasRole(profile.role, REVIEW_ROLES)) return null
  const step = publicStep(caseInfo, profile.role)
  const busy = change.isPending || consent.isPending
  const failed = change.isError ? change : consent.isError ? consent : null

  // Open a dialog about the version on screen; an earlier action's
  // error no longer applies
  const ask = (name) => {
    if (busy) return
    change.reset()
    consent.reset()
    setSeen(caseInfo.version)
    setDialog(name)
  }

  // Move the case, closing any dialog
  const moveTo = (to, attest = false) => {
    setDialog(null)
    change.mutate({ version: seen, to, attest })
  }

  // Send the case back, closing the dialog only once that worked;
  // resolves to whether it did
  const sendBack = async (note) => {
    try {
      await change.mutateAsync({ version: seen, to: "draft", note })
    } catch {
      return false // shown in the dialog
    }
    setDialog(null)
    return true
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {caseInfo.status === "in_review" && (
        <>
          {!canApprove && (step === null || step === "consent") && (
            <Link
              to={`/author/cases/${caseInfo.id}/preview`}
              className={`${BUTTON} bg-accent text-on-accent`}
            >
              Review <span className="sr-only">{caseInfo.title}</span>
            </Link>
          )}
          {canApprove && step === null && (
            <button
              type="button"
              onClick={() => ask("approve")}
              disabled={busy}
              className={`${BUTTON} bg-accent text-on-accent`}
            >
              Approve
            </button>
          )}
          {canApprove && step === "consent" && (
            <button
              type="button"
              onClick={() => ask("consent")}
              disabled={busy}
              className={`${BUTTON} bg-accent text-on-accent`}
            >
              Approve for public library
            </button>
          )}
          {step && step !== "consent" && (
            <span className="text-xs text-muted">{step}</span>
          )}
          <button
            type="button"
            onClick={() => ask("send-back")}
            // Not disabled: closing the dialog mid-send returns focus here
            aria-disabled={busy}
            className={`${BUTTON} border border-line hover:text-accent
              aria-disabled:opacity-50`}
          >
            Send back
          </button>
        </>
      )}
      {caseInfo.status === "published" && (
        <button
          type="button"
          onClick={() => ask("unpublish")}
          disabled={busy}
          className={`${BUTTON} border border-danger text-danger`}
        >
          Unpublish
        </button>
      )}
      {failed && dialog !== "send-back" && (
        <p role="alert" className="w-full text-sm text-danger">
          {errorText(failed.error)}
        </p>
      )}

      <AttestDialog
        open={dialog === "approve"}
        title={`Publish “${caseInfo.title}”?`}
        confirmLabel="Publish"
        onConfirm={() => moveTo("published", true)}
        onCancel={() => setDialog(null)}
      >
        Players can start it straight away.
      </AttestDialog>
      <AttestDialog
        open={dialog === "consent"}
        title={`Share “${caseInfo.title}” publicly?`}
        statement={LICENCE_TEXT}
        confirmLabel="Approve"
        onConfirm={() => {
          setDialog(null)
          consent.mutate({ version: seen, agree: true })
        }}
        onCancel={() => setDialog(null)}
      >
        Every player on Diagnosis Unknown will be able to play it once an
        internal admin publishes it. Editing it later needs a new approval.
      </AttestDialog>
      <SendBackDialog
        open={dialog === "send-back"}
        caseId={caseInfo.id}
        title={caseInfo.title}
        sending={change.isPending}
        error={change.error}
        onSend={sendBack}
        onClose={() => setDialog(null)}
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
