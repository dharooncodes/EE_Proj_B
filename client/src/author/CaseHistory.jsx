// Author:      Wajid Ali Saleem Chaudhry
// Description: A case's status history (who moved it, when, and the
//              reviewer's note) in a disclosure that loads on opening.

import { useState } from "react"
import { LoadError, Loading } from "../components/Loading.jsx"
import { DELETED_USER } from "../lib/roles.js"
import { useCaseHistory } from "./authorApi.js"
import { STATUS_LABELS } from "./editorShared.js"

const DATE = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

// The history list, newest first
function HistoryList({ caseId }) {
  const history = useCaseHistory(caseId)
  if (history.isPending) return <Loading />
  if (history.isError) {
    return (
      <LoadError
        message="Could not load the history."
        onRetry={() => history.refetch()}
      />
    )
  }
  if (history.data.length === 0) {
    return <p className="text-sm text-muted">Not submitted yet.</p>
  }
  return (
    <ol className="space-y-3 text-sm">
      {[...history.data].reverse().map((change) => (
        <li
          key={`${change.changedAt}-${change.toStatus}`}
          className="border-l border-line pl-3"
        >
          <p>
            <span className="font-semibold">
              {STATUS_LABELS[change.fromStatus]} →{" "}
              {STATUS_LABELS[change.toStatus]}
            </span>{" "}
            <span className="text-muted">
              by {change.changedByName ?? DELETED_USER},{" "}
              {DATE.format(new Date(change.changedAt))}
            </span>
          </p>
          {change.note && (
            <p className="mt-1 whitespace-pre-wrap rounded bg-field p-2">
              {change.note}
            </p>
          )}
        </li>
      ))}
    </ol>
  )
}

// "Status history" disclosure; loads the first time it is opened
export function CaseHistory({ caseId }) {
  const [opened, setOpened] = useState(false)
  return (
    <details
      onToggle={(event) => event.currentTarget.open && setOpened(true)}
      className="rounded-xl border border-line bg-panel p-4"
    >
      <summary className="cursor-pointer font-semibold">Status history</summary>
      <div className="mt-3">{opened && <HistoryList caseId={caseId} />}</div>
    </details>
  )
}
