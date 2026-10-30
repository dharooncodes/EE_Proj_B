// Author:      Wajid Ali Saleem Chaudhry
// Description: The play view from homepage.html — Patient Story, Case
//              Workspace and Decision Panel for one attempt.

import { Link, useParams } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { ApiError } from "../lib/api.js"
import { useStartSession } from "../lib/queries.js"
import { CaseWorkspace } from "../play/CaseWorkspace.jsx"
import { DecisionPanel } from "../play/DecisionPanel.jsx"
import { PatientStory } from "../play/PatientStory.jsx"
import { ResultView } from "../play/ResultView.jsx"
import {
  gameErrorMessage,
  useCaseDetail,
  useCategories,
  useReveal,
  useSession,
  useSubmit,
  useTakeAction,
} from "../play/playApi.js"
import { NotFound } from "./NotFound.jsx"

const PANEL = "rounded-xl border border-line bg-panel p-5"

// Missing (or hidden) data looks like not found; anything else retries
function Failure({ error, what, retry }) {
  if (error instanceof ApiError && error.status === 404) {
    return <NotFound what={what} />
  }
  return <LoadError message={`Could not load this ${what}.`} onRetry={retry} />
}

// One attempt at a case
export function Play() {
  const { sessionId } = useParams()
  const session = useSession(sessionId)
  const briefing = useCaseDetail(session.data?.caseId)
  const categories = useCategories()
  const takeAction = useTakeAction(sessionId)
  const submit = useSubmit(sessionId)
  const reveal = useReveal(sessionId)
  const start = useStartSession()

  if (session.isError) {
    return (
      <Failure
        error={session.error}
        what="attempt"
        retry={() => session.refetch()}
      />
    )
  }
  if (briefing.isError) {
    return (
      <Failure
        error={briefing.error}
        what="case"
        retry={() => briefing.refetch()}
      />
    )
  }
  if (!session.data || !briefing.data || !categories.data) return <Loading />

  const attempt = session.data
  const playable = attempt.status === "in_progress"
  const caseListPath = `/disciplines/${briefing.data.discipline.slug}`
  const failed = [takeAction, submit, reveal, start].find((m) => m.isError)
  const action = {
    take: (actionId) => takeAction.mutate(actionId),
    isPending: takeAction.isPending,
  }

  return (
    <div className="mx-auto w-full max-w-7xl p-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">
            {briefing.data.discipline.name} · {briefing.data.difficulty}
          </p>
          <h1 className="font-serif text-3xl">{briefing.data.title}</h1>
          <p className="mt-2 max-w-3xl whitespace-pre-wrap text-sm text-muted">
            {briefing.data.summary}
          </p>
        </div>
        <Link
          to={caseListPath}
          className="rounded border border-accent-2 px-4 py-2 text-sm
            font-semibold uppercase tracking-wider text-accent-2
            hover:bg-accent-2 hover:text-on-accent"
        >
          {playable ? "Save & Exit" : "Back to cases"}
        </Link>
      </div>

      {failed && (
        <p
          role="alert"
          className="mb-4 rounded border border-danger p-3 text-sm
            text-danger"
        >
          {gameErrorMessage(failed.error)}
        </p>
      )}

      {!playable && (
        <div className="mb-6">
          <ResultView
            session={attempt}
            categories={categories.data}
            retry={{
              start: () => start.mutate(attempt.caseId),
              isPending: start.isPending,
            }}
            reveal={reveal}
          />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.6fr_1fr]">
        <div className={PANEL}>
          <PatientStory briefing={briefing.data} />
        </div>
        <div className={PANEL}>
          <CaseWorkspace
            briefing={briefing.data}
            session={attempt}
            playable={playable}
            action={action}
          />
        </div>
        <div className={PANEL}>
          <DecisionPanel
            briefing={briefing.data}
            session={attempt}
            categories={categories.data}
            playable={playable}
            action={action}
            submit={submit}
          />
        </div>
      </div>
    </div>
  )
}
