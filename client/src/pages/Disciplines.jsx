// Author:      Wajid Ali Saleem Chaudhry
// Description: Discipline grid from dashboard.html — first page after
//              sign-in; each card leads to that discipline's cases.

import { Link } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { StatsStrip } from "../components/StatsStrip.jsx"
import { useDisciplines } from "../lib/queries.js"

// Ring colours from the mockup, cycled across the grid (decorative)
const RINGS = [
  "border-indigo-500",
  "border-teal-500",
  "border-rose-500",
  "border-purple-500",
  "border-pink-500",
  "border-yellow-500",
  "border-sky-500",
  "border-red-500",
  "border-orange-500",
  "border-cyan-500",
  "border-green-500",
  "border-amber-500",
]

// "Physical Medicine & Rehabilitation" -> "PM"
const initials = (name) =>
  name
    .split(/\s+/)
    .filter((word) => /^[A-Z]/.test(word))
    .slice(0, 2)
    .map((word) => word[0])
    .join("")

// Card body: initials ring, name and case count
function CardBody({ discipline, ring }) {
  const count = discipline.caseCount
  return (
    <>
      <span
        aria-hidden="true"
        className={`flex h-14 w-14 shrink-0 items-center justify-center
          rounded-full border-2 font-bold text-ink ${ring}`}
      >
        {initials(discipline.name)}
      </span>
      <span className="min-w-0 text-left">
        <span
          className="block font-bold uppercase leading-tight
            tracking-wider"
        >
          {discipline.name}
        </span>{" "}
        <span className="block text-xs tracking-wide text-muted">
          {count === 0
            ? "Coming soon"
            : `${count} case${count === 1 ? "" : "s"}`}
        </span>
      </span>
    </>
  )
}

const CARD =
  "panel-glow flex items-center gap-4 rounded-xl border border-line " +
  "bg-panel p-5"

// Grid of every discipline; empty ones are shown but not links
export function Disciplines() {
  const disciplines = useDisciplines()

  return (
    <section className="mx-auto w-full max-w-7xl p-6">
      <PageHeader
        title="Clinical"
        accent="Disciplines"
        subtitle="Select a specialty to begin case review"
        aside={<StatsStrip />}
      />
      {disciplines.isPending && <Loading />}
      {disciplines.isError && (
        <LoadError
          message="Could not load the disciplines."
          onRetry={() => disciplines.refetch()}
        />
      )}
      {disciplines.data && (
        <ul
          className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3
            xl:grid-cols-4"
        >
          {disciplines.data.map((discipline, i) => {
            const ring = RINGS[i % RINGS.length]
            return (
              <li key={discipline.id}>
                {discipline.caseCount > 0 ? (
                  <Link
                    to={`/disciplines/${discipline.slug}`}
                    className={`${CARD} transition hover:-translate-y-1
                      hover:border-accent`}
                  >
                    <CardBody discipline={discipline} ring={ring} />
                  </Link>
                ) : (
                  <div className={`${CARD} border-dashed`}>
                    <CardBody discipline={discipline} ring={ring} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
