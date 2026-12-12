// Author:      Wajid Ali Saleem Chaudhry
// Description: The audit log in the command centre (H3) — who did
//              what and when, newest first, filtered by action group
//              and organisation, 50 to a page. Internal admins only.

import { useId, useState } from "react"
import { TableScroll } from "../components/TableScroll.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { counted } from "../lib/plural.js"
import { useAudit } from "./adminApi.js"
import { describe } from "./auditText.js"

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`
const PANEL = "space-y-4 rounded-xl border border-line bg-panel p-6"
const WHEN = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

// Filter choices: value sent as ?group=, label shown
const GROUPS = [
  ["", "All actions"],
  ["case", "Cases"],
  ["case_report", "Case reports"],
  ["member", "Members"],
  ["mfa", "Two-step sign-in"],
  ["org", "Organisations"],
  ["retention", "Retention"],
  ["user", "Users"],
]

// One audit row
function EventRow({ event }) {
  const [what, details] = describe(event)
  return (
    <tr className="border-b border-line align-top">
      <td className="whitespace-nowrap py-3 pr-3">
        <time dateTime={event.occurredAt}>
          {WHEN.format(new Date(event.occurredAt))}
        </time>
      </td>
      <td className="py-3 pr-3">
        {event.actor?.name ??
          (event.action === "retention.run" ? "System" : "Deleted user")}
      </td>
      <td className="py-3 pr-3">
        <p>{what}</p>
        {details && <p className="text-xs text-muted">{details}</p>}
      </td>
      <td className="py-3">{event.organization?.name ?? "—"}</td>
    </tr>
  )
}

// The audit log panel
export function AuditLog({ orgs }) {
  const [group, setGroup] = useState("")
  const [org, setOrg] = useState("")
  const [page, setPage] = useState(1)
  const audit = useAudit(group, org, page)
  const groupId = useId()
  const orgId = useId()
  const pages = audit.data
    ? Math.max(1, Math.ceil(audit.data.total / audit.data.pageSize))
    : 1

  return (
    <section aria-labelledby="audit-heading" className={PANEL}>
      <h2 id="audit-heading" className="font-serif text-xl">
        Audit log
      </h2>
      <p className="text-sm text-muted">
        Kept for one year. Case saves list changed fields and row counts, never
        the case text.
      </p>
      <div className="flex flex-wrap gap-3">
        <label htmlFor={groupId} className="sr-only">
          Action
        </label>
        <select
          id={groupId}
          value={group}
          onChange={(event) => {
            setGroup(event.target.value)
            setPage(1)
          }}
          className={`${FIELD_CLASS} max-w-56`}
        >
          {GROUPS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <label htmlFor={orgId} className="sr-only">
          Organisation
        </label>
        <select
          id={orgId}
          value={org}
          onChange={(event) => {
            setOrg(event.target.value)
            setPage(1)
          }}
          className={`${FIELD_CLASS} max-w-72`}
        >
          <option value="">All organisations</option>
          {orgs.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </div>
      {audit.isPending && <Loading />}
      {audit.isError && (
        <LoadError
          message="Could not load the audit log."
          onRetry={() => audit.refetch()}
        />
      )}
      {audit.data?.events.length === 0 && (
        <p className="text-muted">Nothing recorded for these filters.</p>
      )}
      {audit.data?.events.length > 0 && (
        <TableScroll label="Audit log table">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2">
                  When
                </th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">Organisation</th>
              </tr>
            </thead>
            <tbody>
              {audit.data.events.map((event) => (
                <EventRow key={event.id} event={event} />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {audit.data && (
        <nav
          aria-label="Audit log pages"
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
            Page {page} of {pages} · {counted(audit.data.total, "event")}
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
    </section>
  )
}
