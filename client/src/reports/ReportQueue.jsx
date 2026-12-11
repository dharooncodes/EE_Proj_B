// Author:      Wajid Ali Saleem Chaudhry
// Description: Problem reports on the cases the caller handles (H5):
//              open or resolved, newest first, 50 to a page, with
//              resolve (optional note) and reopen. Shown in the partner
//              portal and the command centre; reporters stay anonymous.

import { useId, useState } from "react"
import { TableScroll } from "../components/TableScroll.jsx"
import { SECONDARY_BUTTON } from "../components/buttonStyle.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { Modal } from "../components/Modal.jsx"
import { errorText } from "../lib/errors.js"
import { counted } from "../lib/plural.js"
import { CATEGORY_LABELS, NOTE_MAX } from "./reportText.js"
import { useReopenReport, useReports, useResolveReport } from "./reportsApi.js"

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`
const PANEL = "space-y-4 rounded-xl border border-line bg-panel p-6"
const WHEN = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})
const TABS = [
  ["open", "Open"],
  ["resolved", "Resolved"],
]

// Resolve dialog for one report, with an optional note
function ResolveDialog({ report, onClose }) {
  const [note, setNote] = useState("")
  const resolve = useResolveReport()
  const noteId = useId()
  const helpId = useId()

  // Close and clear
  const close = () => {
    setNote("")
    resolve.reset()
    onClose()
  }

  return (
    <Modal open={Boolean(report)} onClose={close} title="Resolve report">
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          resolve.mutate(
            { id: report.id, note: note.trim() },
            {
              onSuccess: close,
            },
          )
        }}
      >
        <div className="space-y-1">
          <label htmlFor={noteId} className="text-sm font-bold">
            Note (optional)
          </label>
          <p id={helpId} className="text-xs text-muted">
            The person who reported this can see the note in their data export.
          </p>
          <textarea
            id={noteId}
            aria-describedby={helpId}
            rows={3}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className={FIELD_CLASS}
          />
        </div>
        {resolve.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorText(resolve.error)}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={close} className={SECONDARY_BUTTON}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={resolve.isPending}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-extrabold
              uppercase tracking-widest text-on-accent transition
              hover:bg-accent-hover disabled:opacity-50"
          >
            Resolve
          </button>
        </div>
      </form>
    </Modal>
  )
}

// One report as a table row
function ReportRow({ report, showOrg, onResolve, reopen }) {
  return (
    <tr className="border-b border-line align-top">
      <td className="whitespace-nowrap py-3 pr-3">
        <time dateTime={report.createdAt}>
          {WHEN.format(new Date(report.createdAt))}
        </time>
      </td>
      <td className="py-3 pr-3">
        <p>{report.case.title}</p>
        <p className="text-xs text-muted">
          Version {report.caseVersion}
          {showOrg && ` · ${report.organization.name}`}
        </p>
      </td>
      <td className="py-3 pr-3">
        <p className="font-bold">{CATEGORY_LABELS[report.category]}</p>
        <p className="whitespace-pre-wrap break-words">{report.details}</p>
        {report.resolutionNote && (
          <p className="mt-1 text-xs text-muted">
            Note: {report.resolutionNote}
          </p>
        )}
      </td>
      <td className="py-3 text-right">
        {report.status === "open" ? (
          <button
            type="button"
            onClick={() => onResolve(report)}
            className={SECONDARY}
          >
            Resolve
          </button>
        ) : (
          <button
            type="button"
            disabled={reopen.isPending}
            onClick={() => reopen.mutate({ id: report.id })}
            className={SECONDARY}
          >
            Reopen
          </button>
        )}
      </td>
    </tr>
  )
}

// The report queue panel; showOrg adds each case's org (admins)
export function ReportQueue({ showOrg = false }) {
  const [status, setStatus] = useState("open")
  const [page, setPage] = useState(1)
  const [resolving, setResolving] = useState(null)
  const reports = useReports(status, page)
  const reopen = useReopenReport()
  const data = reports.data
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <section aria-labelledby="reports-heading" className={PANEL}>
      <h2 id="reports-heading" className="font-serif text-xl">
        Case reports
      </h2>
      <p className="text-sm text-muted">
        Problems players reported on your cases. Reporters are not shown.
        Resolved reports are kept for one year.
      </p>
      <div role="group" aria-label="Report status" className="flex gap-2">
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            onClick={() => {
              setStatus(value)
              setPage(1)
            }}
            className={`${SECONDARY} ${
              status === value ? "border-accent text-accent" : ""
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {reports.isPending && <Loading />}
      {reports.isError && (
        <LoadError
          message="Could not load the reports."
          onRetry={() => reports.refetch()}
        />
      )}
      {reopen.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(reopen.error)}
        </p>
      )}
      {data?.reports.length === 0 && (
        <p className="text-muted">
          {status === "open" ? "No open reports." : "No resolved reports."}
        </p>
      )}
      {data?.reports.length > 0 && (
        <TableScroll label="Reports table">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2">
                  Reported
                </th>
                <th scope="col">Case</th>
                <th scope="col">Problem</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.reports.map((report) => (
                <ReportRow
                  key={report.id}
                  report={report}
                  showOrg={showOrg}
                  onResolve={setResolving}
                  reopen={reopen}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {data && data.total > data.pageSize && (
        <nav
          aria-label="Report pages"
          className="flex items-center justify-between text-sm"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className={SECONDARY}
          >
            Previous
          </button>
          <p>
            Page {page} of {pages} · {counted(data.total, "report")}
          </p>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
            className={SECONDARY}
          >
            Next
          </button>
        </nav>
      )}
      <ResolveDialog report={resolving} onClose={() => setResolving(null)} />
    </section>
  )
}
