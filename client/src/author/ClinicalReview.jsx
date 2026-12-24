// Author:      Wajid Ali Saleem Chaudhry
// Description: The editor's clinical review panel (H6): who reviewed
//              the case, their credentials and when, its state and
//              due date, and a form for staff to record a new review.

import { useId, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { errorText } from "../lib/errors.js"
import { useRecordClinicalReview } from "./authorApi.js"
import { formatDay, todayIso } from "./clinicalReview.js"
import { ReviewStateChip } from "./ReviewStateChip.jsx"

const MAX_TEXT = 120 // matches the API limit

// One labelled input of the review form
function ReviewInput({ id, label, ...rest }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      <input id={id} required className={FIELD_CLASS} {...rest} />
    </div>
  )
}

// What the stored review says, in one line
function ReviewSummary({ doc }) {
  if (!doc.clinicalReviewedOn) {
    return (
      <p className="text-sm text-muted">
        No clinical review yet. A case needs one before it can be published.
      </p>
    )
  }
  const reviewer = [
    doc.clinicalReviewerName,
    doc.clinicalReviewerCredentials,
  ].join(", ")
  return (
    <p className="text-sm">
      Reviewed by {reviewer} on {formatDay(doc.clinicalReviewedOn)}.{" "}
      <span className="text-muted">
        {doc.reviewState === "outdated" ? (
          "It may not cover the current version, so it needs reviewing again."
        ) : (
          <>
            {doc.reviewState === "overdue" ? "Was due" : "Due again"} by{" "}
            {formatDay(doc.reviewDueOn)}.
          </>
        )}
      </span>
    </p>
  )
}

// Panel for an existing case; the form shows for staff who may record.
// version = the saved one on screen, which the review vouches for;
// dirty = the editor has unsaved changes, which it wouldn't cover
export function ClinicalReview({ doc, version, dirty }) {
  const ids = useId()
  const record = useRecordClinicalReview(doc.id)
  const [form, setForm] = useState({
    name: doc.clinicalReviewerName ?? "",
    credentials: doc.clinicalReviewerCredentials ?? "",
    reviewedOn: todayIso(),
  })
  const [saved, setSaved] = useState(false)
  // The version first shown with this form: a newer one may load
  // meanwhile, and hasn't been checked. Null (use the one on screen)
  // after sending, or after the user's own edits to the case.
  const [started, setStarted] = useState(version)
  // The user is editing the case itself, so they know what's in it
  if (dirty && started !== null) setStarted(null)

  // Update one form field and clear the saved note
  const set = (field) => (event) => {
    setSaved(false)
    setStarted(started ?? version)
    setForm({ ...form, [field]: event.target.value })
  }

  // Send the review; the reply refreshes the case everywhere
  const submit = async (event) => {
    event.preventDefault()
    setStarted(null)
    try {
      await record.mutateAsync({ ...form, version: started ?? version })
      setSaved(true)
    } catch {
      setSaved(false) // shown below the form
    }
  }

  return (
    <section
      aria-labelledby={`${ids}-title`}
      className="space-y-3 rounded-2xl border border-line bg-panel p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2
          id={`${ids}-title`}
          className="mr-auto font-serif text-lg font-bold"
        >
          Clinical review
        </h2>
        <ReviewStateChip state={doc.reviewState} />
      </div>
      <ReviewSummary doc={doc} />
      {!doc.canRecordReview && doc.status !== "draft" && (
        <p className="text-sm text-muted">
          Once a case is submitted, only an admin can change its review.
        </p>
      )}
      {doc.canRecordReview && (
        <form onSubmit={submit} className="space-y-3">
          <p className="text-xs text-muted">
            Name only a clinician who has checked this version and agreed to be
            credited. Players see their name, credentials and the date. Any
            later change to the case, even on the same day, means a new review.
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_11rem]">
            <ReviewInput
              id={`${ids}-name`}
              label="Reviewer name"
              value={form.name}
              onChange={set("name")}
              maxLength={MAX_TEXT}
              autoComplete="off"
            />
            <ReviewInput
              id={`${ids}-credentials`}
              label="Credentials"
              placeholder="e.g. MBBS, MRCP"
              value={form.credentials}
              onChange={set("credentials")}
              maxLength={MAX_TEXT}
              autoComplete="off"
            />
            <ReviewInput
              id={`${ids}-date`}
              label="Review date"
              type="date"
              value={form.reviewedOn}
              onChange={set("reviewedOn")}
              max={todayIso()}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={record.isPending || dirty}
              className="rounded border border-line-strong px-4 py-2 text-sm
                font-semibold uppercase tracking-wider hover:text-accent
                disabled:opacity-60"
            >
              Save review
            </button>
            <p role="status" className="text-sm text-muted">
              {dirty
                ? "Save your changes to the case first"
                : saved
                  ? "Review saved"
                  : ""}
            </p>
          </div>
          {record.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorText(record.error)}
            </p>
          )}
        </form>
      )}
    </section>
  )
}
