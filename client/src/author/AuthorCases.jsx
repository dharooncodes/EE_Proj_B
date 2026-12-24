// Author:      Wajid Ali Saleem Chaudhry
// Description: Cases the caller writes for their organisation (every
//              org for admins), filtered by status or clinical
//              reviews to redo (H6), with New case. Staff only; loaded
//              on demand.

import { useState } from "react"
import { Link } from "react-router"
import { TableScroll } from "../components/TableScroll.jsx"
import { Chip } from "../components/Chip.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { useProfile } from "../auth/profile.js"
import { DELETED_USER } from "../lib/roles.js"
import { useAuthorCases } from "./authorApi.js"
import { CaseStatusChip } from "./CaseStatusChip.jsx"
import { needsReReview } from "./clinicalReview.js"
import { ReviewStateChip } from "./ReviewStateChip.jsx"
import { STATUS_LABELS } from "./editorShared.js"

const DATE = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

// Filter buttons: everything, or one status
const FILTERS = [
  { status: null, label: "All" },
  ...Object.entries(STATUS_LABELS).map(([status, label]) => ({
    status,
    label,
  })),
]

// Pill toggle button look, shared by the filters
const PILL =
  "rounded-full border border-line px-3 py-1 text-xs font-semibold " +
  "uppercase tracking-wider text-muted hover:text-accent " +
  "aria-pressed:border-accent aria-pressed:text-accent"

// Toggle buttons choosing which statuses the table shows
function StatusFilter({ value, onChange }) {
  return (
    <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
      {FILTERS.map((filter) => (
        <button
          key={filter.label}
          type="button"
          aria-pressed={value === filter.status}
          onClick={() => onChange(filter.status)}
          className={PILL}
        >
          {filter.label}
        </button>
      ))}
    </div>
  )
}

// The case table; admins also see which org owns each case
function CaseTable({ cases, showOrg }) {
  return (
    <TableScroll label="Cases table">
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wider text-muted">
          <tr className="border-b border-line">
            <th scope="col" className="py-2">
              Case
            </th>
            <th scope="col">Status</th>
            <th scope="col">Visibility</th>
            <th scope="col">Clinical review</th>
            {showOrg && <th scope="col">Organisation</th>}
            <th scope="col">Author</th>
            <th scope="col" className="text-right">
              Last edited
            </th>
          </tr>
        </thead>
        <tbody>
          {cases.map((row) => (
            <tr key={row.id} className="border-b border-line">
              <td className="py-3">
                <Link
                  to={`/author/cases/${row.id}`}
                  className="text-accent hover:underline"
                >
                  {row.title}
                </Link>
                <span className="block text-xs text-muted">
                  {row.discipline.name}
                  {row.hasAttempts && " · played"}
                </span>
              </td>
              <td>
                <CaseStatusChip status={row.status} />
              </td>
              <td>
                <Chip>
                  {row.visibility === "public" ? "Public" : "Org only"}
                </Chip>
              </td>
              <td>
                <ReviewStateChip state={row.reviewState} />
              </td>
              {showOrg && <td>{row.organization.name}</td>}
              <td className="text-muted">{row.authorName ?? DELETED_USER}</td>
              <td className="text-right text-muted">
                v{row.version} · {DATE.format(new Date(row.updatedAt))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  )
}

// The author's case list
export function AuthorCases() {
  const [status, setStatus] = useState(null)
  const [reReviewOnly, setReReviewOnly] = useState(false)
  const cases = useAuthorCases(status)
  const { data: profile } = useProfile()
  const shown = reReviewOnly
    ? cases.data?.filter((row) => needsReReview(row.reviewState))
    : cases.data

  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 p-6">
      <PageHeader
        title="Your"
        accent="Cases"
        subtitle={
          profile.role === "admin"
            ? "Cases from every organisation"
            : `Cases written for ${profile.organization.name}`
        }
        aside={
          <Link
            to="/author/cases/new"
            className="rounded bg-accent px-4 py-2 text-sm font-semibold
              uppercase tracking-wider text-on-accent"
          >
            New case
          </Link>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <StatusFilter value={status} onChange={setStatus} />
        <button
          type="button"
          aria-pressed={reReviewOnly}
          onClick={() => setReReviewOnly(!reReviewOnly)}
          className={PILL}
        >
          Needs re-review
        </button>
      </div>
      {cases.isPending && <Loading />}
      {cases.isError && (
        <LoadError
          message="Could not load the cases."
          onRetry={() => cases.refetch()}
        />
      )}
      {shown?.length === 0 && reReviewOnly && (
        <p className="text-muted">No cases here need re-review.</p>
      )}
      {shown?.length === 0 && !reReviewOnly && (
        <p className="text-muted">
          No cases here yet.{" "}
          <Link to="/author/cases/new" className="text-accent hover:underline">
            Write the first one
          </Link>
          .
        </p>
      )}
      {shown?.length > 0 && (
        <CaseTable cases={shown} showOrg={profile.role === "admin"} />
      )}
    </section>
  )
}
