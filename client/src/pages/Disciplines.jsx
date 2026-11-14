// Author:      Wajid Ali Saleem Chaudhry
// Description: Discipline grid — first page after sign-in. A Continue
//              card resumes an unfinished case; each discipline card
//              leads to its cases.

import { Link } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { StatsStrip } from "../components/StatsStrip.jsx"
import { useDisciplines, useSessions } from "../lib/queries.js"
import { useCaseDetail } from "../play/playApi.js"

// One heartbeat-style trace per card (decorative)
const ECG_POINTS =
  "0,20 70,20 80,20 86,4 92,36 98,20 170,20 180,20 186,8 192,32 " +
  "198,20 240,20"

// ECG trace for playable disciplines, a flat line for empty ones
function Trace({ live }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 240 40"
      preserveAspectRatio="none"
      className="mt-3.5 block h-10 w-full"
    >
      {live ? (
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          points={ECG_POINTS}
        />
      ) : (
        <line
          x1="0"
          y1="20"
          x2="240"
          y2="20"
          stroke="var(--line)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  )
}

// Card body: name, case count and trace
function CardBody({ discipline }) {
  const count = discipline.caseCount
  return (
    <>
      <span className="block font-serif text-2xl font-bold leading-tight">
        {discipline.name}
      </span>{" "}
      <Trace live={count > 0} />
      <span className="mt-2.5 block font-mono text-sm text-muted">
        {count === 0 ? "Coming soon" : `${count} case${count === 1 ? "" : "s"}`}
      </span>
    </>
  )
}

const CARD = "block h-full rounded-2xl border p-5"

// "Pick up where you left off" — the newest unfinished attempt, if any.
// Sessions arrive newest first. Attempts at a case that has since been
// withdrawn or unshared (its briefing 404s) get no card.
function ContinueCard() {
  const { data } = useSessions()
  const open = data?.find((s) => s.status === "in_progress")
  const briefing = useCaseDetail(open?.caseId)
  if (!open || !briefing.data) return null

  return (
    <div
      className="mb-7 flex flex-wrap items-center justify-between gap-5
        rounded-2xl border border-line bg-panel px-6 py-5"
    >
      <div className="min-w-0">
        <h2
          className="text-xs font-extrabold uppercase tracking-[0.12em]
            text-muted"
        >
          Pick up where you left off
        </h2>
        <p className="mt-1.5 font-serif text-2xl font-bold">{open.caseTitle}</p>
        <p className="mt-1 font-mono text-sm text-muted">
          {open.movesRemaining} moves left · {open.pointsRemaining} pts
        </p>
      </div>
      <Link
        to={`/play/${open.id}`}
        className="cta-glow rounded-xl bg-accent px-7 py-4 font-extrabold
          uppercase tracking-widest text-on-accent transition
          hover:bg-accent-hover"
      >
        Resume case
      </Link>
    </div>
  )
}

// Grid of every discipline; empty ones are shown but not links
export function Disciplines() {
  const disciplines = useDisciplines()

  return (
    <section className="mx-auto w-full max-w-[75rem] px-6 py-10 sm:px-10">
      <PageHeader
        title="Pick your"
        accent="specialty."
        subtitle="Choose a discipline to see its cases"
        aside={<StatsStrip />}
      />
      <ContinueCard />
      {disciplines.isPending && <Loading />}
      {disciplines.isError && (
        <LoadError
          message="Could not load the disciplines."
          onRetry={() => disciplines.refetch()}
        />
      )}
      {disciplines.data && (
        <ul
          className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]
            gap-4"
        >
          {disciplines.data.map((discipline) => (
            <li key={discipline.id}>
              {discipline.caseCount > 0 ? (
                <Link
                  to={`/disciplines/${discipline.slug}`}
                  className={`${CARD} border-line bg-panel transition
                    hover:-translate-y-0.5 hover:border-accent`}
                >
                  <CardBody discipline={discipline} />
                </Link>
              ) : (
                <div className={`${CARD} border-dashed border-line text-muted`}>
                  <CardBody discipline={discipline} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
