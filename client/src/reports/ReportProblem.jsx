// Author:      Wajid Ali Saleem Chaudhry
// Description: "Report a problem with this case" (H5): a quiet link
//              that opens a short form (category and details) sent to
//              the case's handlers. The reporter is never shown to them.
//              An unsent report survives signing in again.

import { useId, useRef, useState } from "react"
import { useKept } from "../auth/useKept.js"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { errorText } from "../lib/errors.js"
import { DETAILS_MAX, REPORT_CATEGORIES } from "./reportText.js"
import { useReportCase } from "./reportsApi.js"

const LINK =
  "inline-flex min-h-6 items-center text-xs font-bold uppercase " +
  "tracking-widest text-muted underline " +
  "decoration-dotted underline-offset-4 transition hover:text-accent"

const EMPTY = { category: "", details: "" }

// The link and its form for caseId
export function ReportProblem({ caseId }) {
  const [open, setOpen] = useState(false)
  const [form, setForm, rereadForm] = useKept(`report:${caseId}`, EMPTY)
  const closings = useRef(0) // how often the form was closed
  const { category, details } = form
  const report = useReportCase(caseId)
  const categoryId = useId()
  const detailsId = useId()
  const hintId = useId()
  const sent = report.isSuccess

  // Update one field; only typed details are worth keeping
  const set = (field) => (event) => {
    const next = { ...form, [field]: event.target.value }
    setForm(next, Boolean(next.details))
  }

  // A finished attempt shows this link twice, so the other form may
  // have changed what is kept
  const show = () => {
    rereadForm()
    setOpen(true)
  }

  // Close and clear, so the next opening starts fresh
  const close = () => {
    closings.current += 1
    setOpen(false)
    setForm(EMPTY, false)
    report.reset()
  }

  // Send the report; the server checks limits and visibility
  const submit = (event) => {
    event.preventDefault()
    const before = closings.current
    // The promise settles even if the page has closed; mutate's own
    // callbacks don't, which would keep a report that was sent
    report.mutateAsync({ category, details: details.trim() }).then(
      () => {
        // Closed meanwhile: the form may hold the next report by now
        if (closings.current === before) setForm(EMPTY, false)
      },
      () => {}, // report.isError shows it
    )
  }

  return (
    <>
      <button type="button" onClick={show} className={LINK}>
        Report a problem with this case
      </button>
      <Modal open={open} onClose={close} title="Report a problem">
        {/* On the page before it has text, so the text is announced */}
        <p role="status" className={sent ? "text-sm" : "sr-only"}>
          {sent &&
            "Thank you. The team who look after this case will review " +
              "your report. They won't see your name."}
        </p>
        {sent ? (
          <div className="mt-6 flex justify-end">
            <button type="button" onClick={close} className={SECONDARY_BUTTON}>
              Close
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1">
              <label htmlFor={categoryId} className="text-sm font-bold">
                What kind of problem?
              </label>
              <select
                id={categoryId}
                required
                value={category}
                onChange={set("category")}
                className={FIELD_CLASS}
              >
                <option value="" disabled>
                  Choose one
                </option>
                {REPORT_CATEGORIES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor={detailsId} className="text-sm font-bold">
                What&apos;s wrong?
              </label>
              <p id={hintId} className="text-xs text-muted">
                Describe the problem in the case. Don&apos;t include details
                about real patients or people.
              </p>
              <textarea
                id={detailsId}
                required
                rows={5}
                maxLength={DETAILS_MAX}
                aria-describedby={hintId}
                value={details}
                onChange={set("details")}
                className={FIELD_CLASS}
              />
              <p className="text-right font-mono text-xs text-muted">
                {details.length}/{DETAILS_MAX}
              </p>
            </div>
            {report.isError && (
              <p role="alert" className="text-sm text-danger">
                {errorText(report.error)}
              </p>
            )}
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={close}
                className={SECONDARY_BUTTON}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={report.isPending || !category || !details.trim()}
                className="rounded-lg bg-accent px-4 py-2 text-sm
                  font-extrabold uppercase tracking-widest text-on-accent
                  transition hover:bg-accent-hover disabled:opacity-50"
              >
                Send report
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  )
}
