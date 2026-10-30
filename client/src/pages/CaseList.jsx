// Author:      Wajid Ali Saleem Chaudhry
// Description: One discipline's cases, each with where the player
//              stands on it and the next thing they can do.

import { Link, useNavigate, useParams } from "react-router"
import { Chip } from "../components/Chip.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { actionLabel, caseStatus, latestByCase } from "../lib/caseStatus.js"
import {
  useCases,
  useDisciplines,
  useSessions,
  useStartSession,
} from "../lib/queries.js"

// One case: summary, chips and its action button
function CaseCard({ item, latest, start }) {
  const navigate = useNavigate()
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
      className="panel-glow flex flex-col gap-3 rounded-xl border
        border-line bg-panel p-5"
    >
      <div className="flex flex-wrap gap-2">
        <Chip tone={status.tone}>{status.label}</Chip>
        <Chip>{item.difficulty}</Chip>
        {item.visibility === "org" && <Chip tone="accent-2">Org</Chip>}
      </div>
      <h2 className="font-serif text-xl">{item.title}</h2>
      <p className="flex-1 whitespace-pre-wrap text-sm text-muted">
        {item.summary}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Could not open this case. Please try again.
        </p>
      )}
      <button
        type="button"
        onClick={act}
        disabled={start.isPending}
        aria-label={`${actionLabel(status)}: ${item.title}`}
        className="self-start rounded border border-accent px-4 py-2
          text-sm font-semibold uppercase tracking-wider text-accent
          transition hover:bg-accent hover:text-on-accent
          disabled:opacity-50"
      >
        {starting ? "Opening…" : actionLabel(status)}
      </button>
    </li>
  )
}

// The discipline's case cards, or a reason there are none
export function CaseList() {
  const { slug } = useParams()
  const disciplines = useDisciplines()
  const cases = useCases(slug)
  const sessions = useSessions()
  const start = useStartSession()

  const discipline = disciplines.data?.find((d) => d.slug === slug)
  const latest = latestByCase(sessions.data)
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
        <ul className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {cases.data.map((item) => (
            <CaseCard
              key={item.id}
              item={item}
              latest={latest.get(item.id)}
              start={start}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
