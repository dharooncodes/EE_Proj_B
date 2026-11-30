// Author:      Wajid Ali Saleem Chaudhry
// Description: One discipline's cases as rich rows — each with
//              difficulty, where the player stands and what's next,
//              including a zero-point replay of finished cases — with
//              a search box and status filters.

import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { Chip } from "../components/Chip.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { usePageTitle } from "../lib/usePageTitle.js"
import { PageHeader } from "../components/PageHeader.jsx"
import {
  CASE_FILTERS,
  actionLabel,
  caseStatus,
  passesFilter,
  progressByCase,
} from "../lib/caseStatus.js"
import {
  useCases,
  useDisciplines,
  useSessions,
  useStartSession,
} from "../lib/queries.js"

// "medium" -> 2 of 3 filled bars, for a quick visual read
const DIFFICULTY_LEVEL = { easy: 1, medium: 2, hard: 3 }

// Difficulty as a label plus three small bars
function Difficulty({ level }) {
  const filled = DIFFICULTY_LEVEL[level] ?? 0
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="flex gap-0.5">
        {[1, 2, 3].map((bar) => (
          <span
            key={bar}
            className={`h-3 w-1.5 rounded-sm ${
              bar <= filled ? "bg-accent" : "bg-line-strong"
            }`}
          />
        ))}
      </span>
      <span className="font-mono text-xs uppercase tracking-wider">
        {level}
      </span>
    </span>
  )
}

const SECONDARY_BUTTON =
  "min-w-[9rem] rounded-xl border border-line-strong px-5 py-3 text-sm " +
  "font-extrabold uppercase tracking-widest text-ink transition " +
  "hover:border-accent disabled:opacity-50"

// The case id a start request was for (a plain id, or a replay)
const targetCase = (variables) => variables?.caseId ?? variables

// One case as a full-width row: what it is, how the player stands on
// it, and what they can do next (plus Replay once it is finished)
function CaseRow({ item, progress, start }) {
  const navigate = useNavigate()
  const latest = progress?.latest
  const status = caseStatus(latest, progress?.openPractice)
  const mine = targetCase(start.variables) === item.id
  const starting = start.isPending && mine
  const failed = start.isError && mine
  const canReplay = progress?.canPractice && !progress.openPractice && !starting

  // Start/resume/retry through the API, or open the finished attempt
  const act = () =>
    status.action === "review"
      ? navigate(`/play/${latest.id}`)
      : start.mutate(item.id)

  return (
    <li
      className="grid gap-4 rounded-2xl border border-line bg-panel p-5
        transition hover:border-line-strong
        md:grid-cols-[minmax(0,1fr)_14rem_auto] md:items-center"
    >
      <div className="min-w-0">
        <h2 className="font-serif text-2xl font-bold leading-tight">
          {item.title}
          {item.visibility === "org" && (
            <span className="ml-3 align-middle">
              <Chip tone="strong">Org</Chip>
            </span>
          )}
        </h2>
        <p className="mt-1.5 line-clamp-2 text-sm text-muted">{item.summary}</p>
      </div>

      <dl
        className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono
          text-sm"
      >
        <dt className="sr-only">Difficulty</dt>
        <dd className="col-span-2">
          <Difficulty level={item.difficulty} />
        </dd>
        <dt className="sr-only">Status</dt>
        <dd className="col-span-2">
          <Chip tone={status.tone}>{status.label}</Chip>
        </dd>
        {progress ? (
          <>
            <dt className="text-muted">Attempts</dt>
            <dd>{progress.attempts}</dd>
            <dt className="text-muted">Best</dt>
            <dd>
              {progress.bestScore === null ? "—" : `${progress.bestScore} pts`}
            </dd>
          </>
        ) : (
          <>
            <dt className="text-muted">Moves</dt>
            <dd>{item.startingMoves}</dd>
            <dt className="text-muted">Hints</dt>
            <dd>{item.hintLimit}</dd>
          </>
        )}
      </dl>

      <div className="flex flex-col items-start gap-2 md:items-end">
        <button
          type="button"
          onClick={act}
          disabled={start.isPending}
          aria-label={`${actionLabel(status)}: ${item.title}`}
          className={
            status.action === "start"
              ? "min-w-[9rem] rounded-xl bg-accent px-5 py-3 text-sm " +
                "font-extrabold uppercase tracking-widest text-on-accent " +
                "transition hover:bg-accent-hover disabled:opacity-50"
              : SECONDARY_BUTTON
          }
        >
          {starting ? "Opening…" : actionLabel(status)}
        </button>
        {canReplay && (
          <button
            type="button"
            onClick={() => start.mutate({ caseId: item.id, practice: true })}
            disabled={start.isPending}
            aria-label={`Replay for no points: ${item.title}`}
            className={SECONDARY_BUTTON}
          >
            Replay{" "}
            <span
              className="font-mono font-medium normal-case tracking-normal
                text-accent-2-ink"
            >
              +0 pts
            </span>
          </button>
        )}
        {failed && (
          <p role="alert" className="text-sm text-danger">
            Could not open this case. Please try again.
          </p>
        )}
      </div>
    </li>
  )
}

// True if the case's title or summary contains the search text
const matches = (item, query) =>
  `${item.title} ${item.summary}`
    .toLowerCase()
    .includes(query.trim().toLowerCase())

// All / New / In progress / Solved toggle buttons
function FilterButtons({ value, onChange }) {
  return (
    <div
      role="group"
      aria-label="Filter cases"
      className="flex flex-wrap gap-1.5"
    >
      {CASE_FILTERS.map((filter) => (
        <button
          key={filter.id}
          type="button"
          aria-pressed={value === filter.id}
          onClick={() => onChange(filter.id)}
          className={`min-h-10 rounded-full border px-4 text-sm font-bold
            transition ${
              value === filter.id
                ? "border-accent bg-field text-ink"
                : "border-line-strong text-ink-2 hover:border-accent"
            }`}
        >
          {filter.label}
        </button>
      ))}
    </div>
  )
}

// The discipline's cases as rows, or a reason there are none
export function CaseList() {
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("all")
  const { slug } = useParams()
  const disciplines = useDisciplines()
  const cases = useCases(slug)
  const sessions = useSessions()
  const start = useStartSession()

  const discipline = disciplines.data?.find((d) => d.slug === slug)
  usePageTitle(discipline?.name)
  const progress = progressByCase(sessions.data)
  const loading = cases.isPending || sessions.isPending
  const failed = cases.isError || sessions.isError
  const ready = !loading && !failed
  const shown = ready
    ? cases.data.filter(
        (item) =>
          matches(item, query) &&
          passesFilter(
            filter,
            caseStatus(
              progress.get(item.id)?.latest,
              progress.get(item.id)?.openPractice,
            ),
          ),
      )
    : []

  return (
    <section className="page-wrap px-6 py-10 sm:px-10">
      <Link
        to="/disciplines"
        className="mb-5 inline-block font-mono text-sm text-muted
          hover:text-accent"
      >
        &larr; All disciplines
      </Link>
      <PageHeader
        title={discipline?.name ?? "Cases"}
        subtitle="Choose a case to investigate"
      />
      {loading && !failed && <Loading />}
      {failed && (
        <LoadError
          message="Could not load the cases."
          onRetry={() => {
            cases.refetch()
            sessions.refetch()
          }}
        />
      )}
      {ready && cases.data.length === 0 && (
        <p className="text-muted">No cases here yet.</p>
      )}
      {ready && cases.data.length > 0 && (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="w-full max-w-md">
              <label htmlFor="case-search" className="sr-only">
                Search cases
              </label>
              <input
                id="case-search"
                type="search"
                placeholder="Search by title or symptom"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className={FIELD_CLASS}
              />
            </div>
            <FilterButtons value={filter} onChange={setFilter} />
          </div>
          <CaseRows
            cases={shown}
            query={query}
            progress={progress}
            start={start}
          />
        </>
      )}
    </section>
  )
}

// The filtered rows, or a note that nothing matched
function CaseRows({ cases, query, progress, start }) {
  const none = cases.length === 0
  const reason = query.trim()
    ? `No cases match \u201c${query.trim()}\u201d.`
    : "No cases match this filter."
  return (
    <>
      {/* On the page before it has text, so the text is announced */}
      <p role="status" className={none ? "text-muted" : "sr-only"}>
        {none && reason}
      </p>
      {!none && (
        <ul className="space-y-3">
          {cases.map((item) => (
            <CaseRow
              key={item.id}
              item={item}
              progress={progress.get(item.id)}
              start={start}
            />
          ))}
        </ul>
      )}
    </>
  )
}
