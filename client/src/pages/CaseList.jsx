// Author:      Wajid Ali Saleem Chaudhry
// Description: One discipline's cases as rich rows — each with
//              difficulty, where the player stands and what's next.

import { Link, useNavigate, useParams } from "react-router"
import { Chip } from "../components/Chip.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { actionLabel, caseStatus, progressByCase } from "../lib/caseStatus.js"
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
              bar <= filled ? "bg-accent" : "bg-line"
            }`}
          />
        ))}
      </span>
      <span className="text-xs uppercase tracking-wider">{level}</span>
    </span>
  )
}

// One case as a full-width row: what it is, how the player stands on
// it, and the one thing they can do next
function CaseRow({ item, progress, start }) {
  const navigate = useNavigate()
  const latest = progress?.latest
  const status = caseStatus(latest)
  const starting = start.isPending && start.variables === item.id
  const failed = start.isError && start.variables === item.id

  // Start/resume/retry through the API, or open the finished attempt
  const act = () =>
    status.action === "review"
      ? navigate(`/play/${latest.id}`)
      : start.mutate(item.id)

  return (
    <li
      className="grid gap-4 p-5 md:grid-cols-[minmax(0,1fr)_14rem_auto]
        md:items-center"
    >
      <div className="min-w-0">
        <h2 className="font-serif text-xl">
          {item.title}
          {item.visibility === "org" && (
            <span className="ml-3 align-middle">
              <Chip tone="accent-2">Org</Chip>
            </span>
          )}
        </h2>
        <p className="mt-1 line-clamp-2 text-sm text-muted">{item.summary}</p>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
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
          className="min-w-[9rem] rounded border border-accent px-4 py-2
            text-sm font-semibold uppercase tracking-wider text-accent
            transition hover:bg-accent hover:text-on-accent
            disabled:opacity-50"
        >
          {starting ? "Opening…" : actionLabel(status)}
        </button>
        {failed && (
          <p role="alert" className="text-sm text-danger">
            Could not open this case. Please try again.
          </p>
        )}
      </div>
    </li>
  )
}

// The discipline's cases as rows, or a reason there are none
export function CaseList() {
  const { slug } = useParams()
  const disciplines = useDisciplines()
  const cases = useCases(slug)
  const sessions = useSessions()
  const start = useStartSession()

  const discipline = disciplines.data?.find((d) => d.slug === slug)
  const progress = progressByCase(sessions.data)
  const loading = cases.isPending || sessions.isPending
  const failed = cases.isError || sessions.isError

  return (
    <section className="mx-auto w-full max-w-7xl p-6">
      <Link
        to="/disciplines"
        className="mb-4 inline-block text-sm text-muted hover:text-accent"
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
      {!loading && !failed && cases.data.length === 0 && (
        <p className="text-muted">No cases here yet.</p>
      )}
      {!loading && !failed && cases.data.length > 0 && (
        <ul
          className="panel-glow divide-y divide-line rounded-xl border
            border-line bg-panel"
        >
          {cases.data.map((item) => (
            <CaseRow
              key={item.id}
              item={item}
              progress={progress.get(item.id)}
              start={start}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
