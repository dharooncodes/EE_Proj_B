// Author:      Wajid Ali Saleem Chaudhry
// Description: Every attempt the player has made, newest first, with
//              its result and score.

import { Link } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { StatsStrip } from "../components/StatsStrip.jsx"
import { attemptResult } from "../lib/caseStatus.js"
import { useSessions } from "../lib/queries.js"

const DATE = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

// Table of attempts, each linking to its play view
export function History() {
  const sessions = useSessions()

  return (
    <section className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="Case"
        accent="History"
        subtitle="Every attempt you have made"
        aside={<StatsStrip />}
      />
      {sessions.isPending && <Loading />}
      {sessions.isError && (
        <LoadError
          message="Could not load your history."
          onRetry={() => sessions.refetch()}
        />
      )}
      {sessions.data?.length === 0 && (
        <p className="text-muted">
          No attempts yet.{" "}
          <Link to="/disciplines" className="text-accent hover:underline">
            Pick a case
          </Link>{" "}
          to get started.
        </p>
      )}
      {sessions.data?.length > 0 && (
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wider text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="py-2">
                Case
              </th>
              <th scope="col">Attempt</th>
              <th scope="col">Result</th>
              <th scope="col" className="text-right">
                Score
              </th>
              <th scope="col" className="text-right">
                Started
              </th>
            </tr>
          </thead>
          <tbody>
            {sessions.data.map((session) => (
              <tr key={session.id} className="border-b border-line">
                <td className="py-3">
                  <Link
                    to={`/play/${session.id}`}
                    className="text-accent hover:underline"
                  >
                    {session.caseTitle}
                  </Link>
                </td>
                <td>{session.attempt}</td>
                <td>{attemptResult(session)}</td>
                <td className="text-right">{session.score ?? "—"}</td>
                <td className="text-right text-muted">
                  {DATE.format(new Date(session.startedAt))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
