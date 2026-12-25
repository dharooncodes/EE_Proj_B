// Author:      Wajid Ali Saleem Chaudhry
// Description: The play view — case header with moves and points,
//              then actions, evidence + verdict and the patient file as
//              three columns (one section at a time on phones).

import { useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router"
import { DisclaimerStrip } from "../components/Disclaimer.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { ApiError } from "../lib/api.js"
import { latestError } from "../lib/errors.js"
import { usePageTitle } from "../lib/usePageTitle.js"
import { useScrollClearance } from "../lib/useScrollClearance.js"
import { useStartSession } from "../lib/queries.js"
import { Accusation } from "../play/Accusation.jsx"
import { ActionsPanel } from "../play/ActionsPanel.jsx"
import { CaseBrief } from "../play/CaseBrief.jsx"
import { ConsultPopup } from "../play/ConsultPopup.jsx"
import { EvidenceBoard } from "../play/EvidenceBoard.jsx"
import { PatientFile } from "../play/PatientFile.jsx"
import { ResultView } from "../play/ResultView.jsx"
import { ReportProblem } from "../reports/ReportProblem.jsx"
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

// Wide screens: three columns, side panels sticky and self-scrolling
const SIDE_PANEL =
  "rounded-2xl border border-line bg-panel p-5 lg:sticky lg:top-4 " +
  "lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto"

// Phone section tabs, in order
const SECTIONS = [
  { id: "brief", label: "Brief" },
  { id: "evidence", label: "Evidence" },
  { id: "actions", label: "Actions" },
]

// Big serif number over a small caps label
function Counter({ value, label, accent = false }) {
  return (
    <p className="text-center">
      <span
        className={`block font-serif text-4xl font-black leading-none
          sm:text-5xl ${accent ? "text-accent" : ""}`}
      >
        {value}
      </span>{" "}
      <span
        className="text-[0.7rem] font-extrabold uppercase tracking-[0.12em]
          text-muted"
      >
        {label}
      </span>
    </p>
  )
}

// Moves and points left, plus the way out
function Counters({ session, exitPath, playable }) {
  return (
    <div className="flex items-center gap-5 sm:gap-6">
      <Counter
        value={session.movesRemaining}
        label={`of ${session.startingMoves} moves left`}
      />
      <span aria-hidden="true" className="h-12 w-px bg-line" />
      <Counter value={session.pointsRemaining} label="points" accent />
      <Link
        to={exitPath}
        className="ml-1 rounded-lg border border-line-strong px-4 py-3
          text-xs font-extrabold uppercase tracking-widest text-ink
          transition hover:border-accent"
      >
        {playable ? "Save & Exit" : "Back to cases"}
      </Link>
    </div>
  )
}

// Phone-only switcher between the three sections
function SectionTabs({ current, onChange, evidenceCount }) {
  return (
    <div
      role="group"
      aria-label="Case sections"
      className="flex border-b border-line bg-header px-4 lg:hidden"
    >
      {SECTIONS.map((section) => (
        <button
          key={section.id}
          type="button"
          aria-pressed={current === section.id}
          onClick={() => onChange(section.id)}
          className="flex-1 border-b-[3px] border-transparent py-3.5 text-xs
            font-extrabold uppercase tracking-widest text-muted
            aria-pressed:border-accent aria-pressed:text-ink"
        >
          {section.label}
          {section.id === "evidence" && ` · ${evidenceCount}`}
        </button>
      ))}
    </div>
  )
}

// The attempt's case is no longer visible (player left the org, or the
// case was unpublished). History stays readable, so show the outcome
// without the briefing; nothing more can be played.
function HiddenCase({ session, categories }) {
  const ended = session.status !== "in_progress"
  return (
    <>
      <DisclaimerStrip />
      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <div>
          <h1 className="font-serif text-4xl font-black">
            Case no longer available
          </h1>
          <p className="mt-2 text-sm text-muted">
            This case has been withdrawn or is no longer shared with you, so its
            details can&apos;t be shown.
          </p>
        </div>
        {ended && (
          <ResultView
            session={{
              ...session,
              canRetry: false,
              canReveal: false,
              canPractice: false,
            }}
            categories={categories}
            retry={{ start: () => {}, isPending: false }}
            reveal={{ mutate: () => {}, isPending: false }}
          />
        )}
        <Link to="/history" className="text-accent hover:underline">
          &larr; Back to your history
        </Link>
      </div>
    </>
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
  const [section, setSection] = useState(null) // phone tab; null = auto
  usePageTitle(briefing.data?.title)
  const status = session.data?.status
  const verdictBar = useScrollClearance("bottom")
  const wasPlayable = useRef(false)
  const [seenStatus, setSeenStatus] = useState(status)

  // Phones show one tab at a time, and the result is on Evidence
  if (status !== seenStatus) {
    setSeenStatus(status)
    if (seenStatus === "in_progress") setSection("evidence")
  }

  // When the attempt ends here, take focus to how it ended
  useEffect(() => {
    if (status === "in_progress") wasPlayable.current = true
    else if (status && wasPlayable.current) {
      const heading = document.getElementById("result-title")
      if (!heading) return
      wasPlayable.current = false
      heading.setAttribute("tabindex", "-1")
      heading.focus()
    }
  })

  // Once loaded, a failed refetch keeps the page up, so a half-typed
  // note or verdict survives; a missing attempt still replaces it
  if (session.isError && (!session.data || session.error.status === 404)) {
    return (
      <Failure
        error={session.error}
        what="attempt"
        retry={() => session.refetch()}
      />
    )
  }
  if (categories.isError && !categories.data) {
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
  if (briefing.isError && !briefing.data && !hidden) {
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
  const moves = [takeAction, submit, reveal, start]
  const error = latestError(moves)
  // One move at a time, so a later one can't hide that this one failed
  const busy = moves.some((move) => move.isPending)
  // Phones open on the brief until something has been found
  const shown = section ?? (attempt.actions.length ? "evidence" : "brief")
  // Classes that hide a column on phones unless its tab is chosen
  const onPhone = (id) => (shown === id ? "" : "hidden lg:block")
  // Phone shortcut: jump to the Evidence tab's verdict form
  const showVerdict = () => {
    setSection("evidence")
    requestAnimationFrame(() =>
      document.getElementById("accuse-heading")?.scrollIntoView?.(),
    )
  }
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
    isPending: busy,
  }

  return (
    <div className="flex flex-1 flex-col">
      <CaseBrief
        brief={brief}
        back={{
          to: caseListPath,
          label: `${brief.discipline.name} · ${
            attempt.isPractice
              ? `Practice ${attempt.attempt} (no points)`
              : `Attempt ${attempt.attempt}`
          }`,
        }}
        footer={<ReportProblem caseId={attempt.caseId} />}
        aside={
          <Counters
            session={attempt}
            exitPath={caseListPath}
            playable={playable}
          />
        }
      />
      <SectionTabs
        current={shown}
        onChange={setSection}
        evidenceCount={attempt.actions.length}
      />

      {error && (
        <p
          role="alert"
          className="mx-4 mt-4 rounded-xl border border-danger p-3 text-sm
            text-danger sm:mx-10"
        >
          {gameErrorMessage(error)}
        </p>
      )}

      <div
        className="grid flex-1 items-start gap-4 px-4 py-5 sm:px-10
          lg:grid-cols-[minmax(14rem,17rem)_minmax(0,1fr)_minmax(16rem,18rem)]"
      >
        <aside
          aria-label="Actions"
          className={`${SIDE_PANEL} ${onPhone("actions")}`}
        >
          <ActionsPanel
            briefing={brief}
            session={attempt}
            playable={playable}
            action={action}
          />
        </aside>
        <div className={`min-w-0 space-y-4 ${onPhone("evidence")}`}>
          <EvidenceBoard briefing={brief} session={attempt} />
          {playable ? (
            <Accusation
              patientName={brief.patientName}
              categories={categories.data}
              busy={busy}
              onSubmit={submit.mutate}
            />
          ) : (
            <ResultView
              session={attempt}
              categories={categories.data}
              retry={{
                start: () => start.mutate(attempt.caseId),
                practice: () =>
                  start.mutate({ caseId: attempt.caseId, practice: true }),
                isPending: busy,
              }}
              reveal={{ mutate: reveal.mutate, isPending: busy }}
              reportable
            />
          )}
        </div>
        <aside
          aria-label="Patient file"
          className={`${SIDE_PANEL} ${onPhone("brief")}`}
        >
          <PatientFile briefing={brief} session={attempt} />
        </aside>
      </div>
      {playable && shown !== "evidence" && (
        <div
          ref={verdictBar}
          className="sticky bottom-0 border-t border-line
            bg-header px-4 py-3.5 backdrop-blur-md lg:hidden"
        >
          <button
            type="button"
            onClick={showVerdict}
            className="cta-glow w-full rounded-xl bg-accent py-4
              font-extrabold uppercase tracking-widest text-on-accent"
          >
            Give your verdict
          </button>
        </div>
      )}
      <ConsultPopup consult={popup} onDismiss={() => setPopup(null)} />
    </div>
  )
}
