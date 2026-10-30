// Author:      Wajid Ali Saleem Chaudhry
// Description: The play view from homepage.html — actions on the left,
//              evidence and accusation centre, patient file on the right.

import { useState } from "react"
import { Link, useParams } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { ApiError } from "../lib/api.js"
import { useStartSession } from "../lib/queries.js"
import { Accusation } from "../play/Accusation.jsx"
import { ActionsPanel } from "../play/ActionsPanel.jsx"
import { ConsultPopup } from "../play/ConsultPopup.jsx"
import { EvidenceBoard } from "../play/EvidenceBoard.jsx"
import { PatientFile } from "../play/PatientFile.jsx"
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

// Missing (or hidden) data looks like not found; anything else retries
function Failure({ error, what, retry }) {
  if (error instanceof ApiError && error.status === 404) {
    return <NotFound what={what} />
  }
  return <LoadError message={`Could not load this ${what}.`} onRetry={retry} />
}

// Side panels scroll on their own on wide screens, as in the mockup
const SIDE_PANEL =
  "bg-field/40 p-4 lg:sticky lg:top-0 lg:max-h-dvh lg:overflow-y-auto"

// Strip under the header: which case, moves and points left, exit
function PlayBar({ brief, session, exitPath, playable }) {
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-3
        border-b border-line bg-panel/60 px-4 py-2.5 sm:px-6"
    >
      <span
        className="rounded border border-line bg-field px-2.5 py-1
          font-mono text-xs uppercase tracking-[0.08em] text-muted"
      >
        {brief.discipline.name} · Attempt {session.attempt}
      </span>
      <div className="flex flex-wrap items-center gap-3">
        <span
          className="rounded border border-warn px-3 py-1 font-mono
            text-xs text-warn"
        >
          <span className="text-base font-semibold">
            {session.movesRemaining}
          </span>{" "}
          / {session.startingMoves} moves left
        </span>
        <span
          className="rounded border border-accent px-3 py-1 font-mono
            text-xs text-accent"
        >
          <span className="text-base font-semibold">
            {session.pointsRemaining}
          </span>{" "}
          pts available
        </span>
        <Link
          to={exitPath}
          className="rounded border border-accent-2 px-3 py-1 text-xs
            font-semibold uppercase tracking-wider text-accent-2
            hover:bg-accent-2 hover:text-on-accent"
        >
          {playable ? "Save & Exit" : "Back to cases"}
        </Link>
      </div>
    </div>
  )
}

// Banner: case title, summary and quick-fact tags
function CaseBrief({ brief }) {
  const tags = [
    { text: brief.difficulty, tone: "border-warn/40 text-warn" },
    {
      text: `${brief.patientAge} · ${brief.patientSex}`,
      tone: "border-accent/40 text-accent",
    },
    {
      text: `${brief.startingMoves} moves`,
      tone: "border-accent/40 text-accent",
    },
    {
      text: `${brief.hintLimit} free hint${brief.hintLimit === 1 ? "" : "s"}`,
      tone: "border-danger/40 text-danger",
    },
  ]
  return (
    <div
      className="flex items-start gap-4 border-b border-line bg-panel/40
        px-4 py-4 sm:px-6"
    >
      <span
        aria-hidden="true"
        className="flex h-11 w-11 shrink-0 items-center justify-center
          rounded-lg border border-warn/30 bg-warn/10 text-xl"
      >
        🏥
      </span>
      <div className="min-w-0">
        <h1 className="font-serif text-xl">{brief.title}</h1>
        <p className="mt-1 max-w-4xl whitespace-pre-wrap text-sm text-muted">
          {brief.summary}
        </p>
        <ul aria-label="Case facts" className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag.text}
              className={`rounded border px-2 py-0.5 font-mono text-[0.7rem]
                uppercase tracking-wider ${tag.tone}`}
            >
              {tag.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

// The attempt's case is no longer visible (player left the org, or the
// case was unpublished). History stays readable, so show the outcome
// without the briefing; nothing more can be played.
function HiddenCase({ session, categories }) {
  const ended = session.status !== "in_progress"
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="font-serif text-3xl">Case no longer available</h1>
        <p className="mt-2 text-sm text-muted">
          This case has been withdrawn or is no longer shared with you, so its
          details can&apos;t be shown.
        </p>
      </div>
      {ended && (
        <ResultView
          session={{ ...session, canRetry: false, canReveal: false }}
          categories={categories}
          retry={{ start: () => {}, isPending: false }}
          reveal={{ mutate: () => {}, isPending: false }}
        />
      )}
      <Link to="/history" className="text-accent hover:underline">
        &larr; Back to your history
      </Link>
    </div>
  )
}

// /play/:sessionId — a fresh Play per attempt, so state such as a
// failed action's alert never carries over to the next attempt
export function PlayRoute() {
  const { sessionId } = useParams()
  return <Play key={sessionId} sessionId={sessionId} />
}

// One attempt at a case
function Play({ sessionId }) {
  const session = useSession(sessionId)
  const briefing = useCaseDetail(session.data?.caseId)
  const categories = useCategories()
  const takeAction = useTakeAction(sessionId)
  const submit = useSubmit(sessionId)
  const reveal = useReveal(sessionId)
  const start = useStartSession()
  const [popup, setPopup] = useState(null) // consultant advice shown

  if (session.isError) {
    return (
      <Failure
        error={session.error}
        what="attempt"
        retry={() => session.refetch()}
      />
    )
  }
  if (categories.isError) {
    return (
      <LoadError
        message="Could not load the answer options."
        onRetry={() => categories.refetch()}
      />
    )
  }
  const hidden =
    briefing.error instanceof ApiError && briefing.error.status === 404
  if (hidden && session.data && categories.data) {
    return <HiddenCase session={session.data} categories={categories.data} />
  }
  if (briefing.isError && !hidden) {
    return (
      <LoadError
        message="Could not load this case."
        onRetry={() => briefing.refetch()}
      />
    )
  }
  if (!session.data || !briefing.data || !categories.data) return <Loading />

  const attempt = session.data
  const brief = briefing.data
  const playable = attempt.status === "in_progress"
  const caseListPath = `/disciplines/${brief.discipline.slug}`
  const failed = [takeAction, submit, reveal, start].find((m) => m.isError)
  const action = {
    // Spend an action; a consult also pops its advice up on screen
    take: (actionId) =>
      takeAction.mutate(actionId, {
        onSuccess: (view) => {
          const consult = view.actions.find(
            (a) => a.id === actionId && a.kind === "consult",
          )
          if (consult) setPopup(consult)
        },
      }),
    isPending: takeAction.isPending,
  }

  return (
    <div className="flex flex-1 flex-col">
      <PlayBar
        brief={brief}
        session={attempt}
        exitPath={caseListPath}
        playable={playable}
      />
      <CaseBrief brief={brief} />

      {failed && (
        <p
          role="alert"
          className="mx-4 mt-4 rounded border border-danger p-3 text-sm
            text-danger sm:mx-6"
        >
          {gameErrorMessage(failed.error)}
        </p>
      )}

      <div
        className="grid flex-1 gap-px bg-line
          lg:grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)_minmax(16rem,19rem)]"
      >
        <aside aria-label="Actions" className={SIDE_PANEL}>
          <ActionsPanel
            briefing={brief}
            session={attempt}
            playable={playable}
            action={action}
          />
        </aside>
        <div className="space-y-6 bg-page p-4 sm:p-6">
          <EvidenceBoard briefing={brief} session={attempt} />
          {playable ? (
            <Accusation
              patientName={brief.patientName}
              categories={categories.data}
              busy={submit.isPending}
              onSubmit={submit.mutate}
            />
          ) : (
            <ResultView
              session={attempt}
              categories={categories.data}
              retry={{
                start: () => start.mutate(attempt.caseId),
                isPending: start.isPending,
              }}
              reveal={reveal}
            />
          )}
        </div>
        <aside aria-label="Patient file" className={SIDE_PANEL}>
          <PatientFile briefing={brief} session={attempt} />
        </aside>
      </div>
      <ConsultPopup consult={popup} onDismiss={() => setPopup(null)} />
    </div>
  )
}
