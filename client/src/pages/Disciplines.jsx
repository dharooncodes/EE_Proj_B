// Author:      Wajid Ali Saleem Chaudhry
// Description: Discipline grid — first page after sign-in. A Continue
//              card resumes an unfinished case; disciplines with cases
//              are cards (icon, count, solved progress) leading to
//              them, the rest a short list below.
//              A search box filters both once the list gets long.

import { useState } from "react"
import { Link } from "react-router"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { SpecialtyIcon } from "../components/SpecialtyIcon.jsx"
import { StatsStrip } from "../components/StatsStrip.jsx"
import { useDisciplines, useSessions } from "../lib/queries.js"
import { useCaseDetail } from "../play/playApi.js"

const SEARCH_FROM = 9 // show search when there are more disciplines
const COMPACT_FROM = 9 // smaller cards from this many with cases

// "3 cases" / "1 case"
const caseCount = (n) => `${n} case${n === 1 ? "" : "s"}`

// "Not started" / "1 of 4 solved" / "All solved"
function progressText({ caseCount: total, solvedCount: solved = 0 }) {
  if (solved === 0) return "Not started"
  return solved >= total ? "All solved" : `${solved} of ${total} solved`
}

// Thin bar showing the share of a discipline's cases solved
function ProgressBar({ discipline }) {
  const { caseCount: total, solvedCount: solved = 0 } = discipline
  const percent = total ? Math.min(100, (solved / total) * 100) : 0
  return (
    <span
      aria-hidden="true"
      className="mt-3.5 block h-1.5 overflow-hidden rounded-full bg-field"
    >
      <span
        className="block h-full rounded-full bg-accent-2"
        style={{ width: `${percent}%` }}
      />
    </span>
  )
}

// A discipline with cases, linking to them: icon, count, name and
// progress; or icon, name and count on one line when compact
function DisciplineCard({ discipline, compact }) {
  const count = caseCount(discipline.caseCount)
  const progress = progressText(discipline)
  const link =
    "block h-full rounded-2xl border border-line bg-panel transition " +
    "hover:-translate-y-0.5 hover:border-accent"
  if (compact) {
    return (
      <Link
        to={`/disciplines/${discipline.slug}`}
        className={`${link} flex items-center gap-3 px-4 py-3`}
      >
        <SpecialtyIcon
          slug={discipline.slug}
          className="h-6 w-6 shrink-0 text-accent"
        />
        <span className="min-w-0 flex-1 font-serif text-lg font-bold">
          {discipline.name}
        </span>{" "}
        <span className="shrink-0 font-mono text-sm text-muted">{count}</span>
      </Link>
    )
  }
  return (
    <Link to={`/disciplines/${discipline.slug}`} className={`${link} p-5`}>
      <span className="flex items-start justify-between gap-3">
        <span
          className="flex h-13 w-13 items-center justify-center rounded-xl
            bg-field text-accent"
        >
          <SpecialtyIcon slug={discipline.slug} />
        </span>
        <span className="font-mono text-sm text-muted">{count}</span>
      </span>{" "}
      <span className="mt-4 block font-serif text-2xl font-bold leading-tight">
        {discipline.name}
      </span>{" "}
      <ProgressBar discipline={discipline} />
      <span
        className={`mt-2 block text-sm ${
          progress === "All solved"
            ? "font-bold text-accent-2-ink"
            : "text-muted"
        }`}
      >
        {progress}
      </span>
    </Link>
  )
}

// True if the discipline's name contains the search text
const matches = (discipline, query) =>
  discipline.name.toLowerCase().includes(query.trim().toLowerCase())

// Disciplines without cases yet, as one short wrapped list of names,
// each with its icon
function ComingSoon({ disciplines }) {
  if (disciplines.length === 0) return null
  return (
    <section aria-labelledby="coming-soon-heading" className="mt-10">
      <h2
        id="coming-soon-heading"
        className="text-xs font-extrabold uppercase tracking-[0.12em]
          text-muted"
      >
        Coming soon
      </h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        {disciplines.map((discipline) => (
          <li
            key={discipline.id}
            className="flex items-center gap-2 rounded-full border
              border-dashed border-line-strong py-1 pl-2.5 pr-3 text-sm
              text-muted"
          >
            <SpecialtyIcon slug={discipline.slug} className="h-4 w-4" />
            {discipline.name}
          </li>
        ))}
      </ul>
    </section>
  )
}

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

// Cards for disciplines with cases, then the ones still to come
export function Disciplines() {
  const [query, setQuery] = useState("")
  const disciplines = useDisciplines()
  const all = disciplines.data ?? []
  const searchable = all.length >= SEARCH_FROM
  // The box hides on short lists; drop its text so it can't filter then
  const filter = searchable ? query : ""
  const allPlayable = all.filter((d) => d.caseCount > 0)
  const compact = allPlayable.length >= COMPACT_FROM
  const playable = allPlayable.filter((d) => matches(d, filter))
  const upcoming = all.filter((d) => d.caseCount === 0 && matches(d, filter))
  const nothingFound = filter.trim() !== "" && !playable.length
  const noMatch = nothingFound && allPlayable.length > 0

  return (
    <section className="page-wrap px-6 py-10 sm:px-10">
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
        <>
          {searchable && (
            <div className="mb-5 max-w-md">
              <label htmlFor="discipline-search" className="sr-only">
                Search specialties
              </label>
              <input
                id="discipline-search"
                type="search"
                placeholder="Search specialties"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
          )}
          {allPlayable.length === 0 && (
            <p className="text-muted">No cases are published yet.</p>
          )}
          {/* On the page before it has text, so the text is announced */}
          <p role="status" className={noMatch ? "text-muted" : "sr-only"}>
            {noMatch && `No specialties with cases match “${filter.trim()}”.`}
          </p>
          <ul
            className={`grid ${
              compact
                ? "grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3"
                : "grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4"
            }`}
          >
            {playable.map((discipline) => (
              <li key={discipline.id}>
                <DisciplineCard discipline={discipline} compact={compact} />
              </li>
            ))}
          </ul>
          <ComingSoon disciplines={upcoming} />
        </>
      )}
    </section>
  )
}
