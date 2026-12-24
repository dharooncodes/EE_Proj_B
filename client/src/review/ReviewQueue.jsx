// Author:      Wajid Ali Saleem Chaudhry
// Description: Cases waiting for approval, and published ones that can
//              be unpublished — the reviewer's own org (every org for
//              admins). Staff only; loaded on demand.

import { Link } from "react-router"
import { useProfile } from "../auth/profile.js"
import { useAuthorCases } from "../author/authorApi.js"
import { ReviewStateChip } from "../author/ReviewStateChip.jsx"
import { Chip } from "../components/Chip.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { DELETED_USER } from "../lib/roles.js"
import { ReviewActions } from "./ReviewActions.jsx"

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })

// One case in a review list, with its preview and review buttons
function ReviewRow({ row, showOrg }) {
  return (
    <li
      className="flex flex-wrap items-center gap-4 rounded-xl border
        border-line bg-panel p-4"
    >
      <div className="mr-auto min-w-0">
        <Link
          to={`/author/cases/${row.id}/preview`}
          className="font-semibold text-accent hover:underline"
        >
          {row.title}
        </Link>
        <p className="text-xs text-muted">
          {row.discipline.name} · {row.authorName ?? DELETED_USER}
          {showOrg && ` · ${row.organization.name}`} · updated{" "}
          {DATE.format(new Date(row.updatedAt))}
        </p>
      </div>
      <ReviewStateChip state={row.reviewState} labelled />
      <Chip>{row.visibility === "public" ? "Public" : "Org only"}</Chip>
      <ReviewActions caseInfo={row} />
    </li>
  )
}

// One status's cases as a titled list
function ReviewList({ status, title, empty, showOrg }) {
  const cases = useAuthorCases(status)
  return (
    <section aria-labelledby={`${status}-heading`} className="space-y-3">
      <h2 id={`${status}-heading`} className="font-serif text-xl">
        {title} {cases.data && `(${cases.data.length})`}
      </h2>
      {cases.isPending && <Loading />}
      {cases.isError && (
        <LoadError
          message="Could not load these cases."
          onRetry={() => cases.refetch()}
        />
      )}
      {cases.data?.length === 0 && <p className="text-muted">{empty}</p>}
      {cases.data?.length > 0 && (
        <ul className="space-y-3">
          {cases.data.map((row) => (
            <ReviewRow key={row.id} row={row} showOrg={showOrg} />
          ))}
        </ul>
      )}
    </section>
  )
}

// The review queue, then what is live
export function ReviewQueue() {
  const { data: profile } = useProfile()
  const showOrg = profile.role === "admin"
  return (
    <section className="mx-auto w-full max-w-6xl space-y-8 p-6">
      <PageHeader
        title="Review"
        accent="Queue"
        subtitle={
          showOrg
            ? "Cases from every organisation"
            : `Cases from ${profile.organization.name}`
        }
      />
      <ReviewList
        status="in_review"
        title="Waiting for review"
        empty="Nothing to review right now."
        showOrg={showOrg}
      />
      <ReviewList
        status="published"
        title="Published"
        empty="No published cases yet."
        showOrg={showOrg}
      />
    </section>
  )
}
