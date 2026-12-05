// Author:      Wajid Ali Saleem Chaudhry
// Description: Every attempt the player has made, newest first, with
//              its result and score.

import { Link } from "react-router"
import { TableScroll } from "../components/TableScroll.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { StatsStrip } from "../components/StatsStrip.jsx"
import { attemptName, attemptResult } from "../lib/caseStatus.js"
import { useSessions } from "../lib/queries.js"

const DATE = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})

// Table of attempts, each linking to its play view
export function History() {
  const sessions = useSessions()

  return (
    <section className="page-wrap px-6 py-10 sm:px-10">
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
        <TableScroll
          label="Attempts table"
          className="rounded-2xl border border-line bg-panel"
        >
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead
              className="text-xs font-extrabold uppercase tracking-[0.12em]
              text-muted"
            >
              <tr className="border-b border-line-strong">
                <th scope="col" className="px-5 py-3">
                  Case
                </th>
                <th scope="col">Attempt</th>
                <th scope="col">Result</th>
                <th scope="col" className="text-right">
                  Score
                </th>
                <th scope="col" className="px-5 text-right">
                  Started
                </th>
              </tr>
            </thead>
            <tbody>
              {sessions.data.map((session) => (
                <tr
                  key={session.id}
                  className="border-b border-line last:border-0"
                >
                  <td className="px-5 py-3.5">
                    {session.visible ? (
                      <Link
                        to={`/play/${session.id}`}
                        className="font-serif text-base font-bold text-ink
                        hover:text-accent"
                      >
                        {session.caseTitle}
                      </Link>
                    ) : (
                      // Unpublished, or from an org the player left
                      <>
                        <span
                          className="font-serif text-base font-bold
                          text-muted"
                        >
                          {session.caseTitle}
                        </span>
                        <span className="block text-xs text-muted">
                          No longer available
                        </span>
                      </>
                    )}
                  </td>
                  <td className="font-mono">{attemptName(session)}</td>
                  <td>{attemptResult(session)}</td>
                  <td className="text-right font-mono">
                    {session.score ?? "—"}
                  </td>
                  <td className="px-5 text-right font-mono text-muted">
                    {DATE.format(new Date(session.startedAt))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
    </section>
  )
}
