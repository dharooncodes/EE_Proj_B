// Author:      Wajid Ali Saleem Chaudhry
// Description: Data tab — every investigation as a card: a button to
//              spend moves on it, or its unlocked result.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { costLabel } from "./format.js"

const CONFIRM_FROM = 2 // ask before actions costing this many moves

// An unlocked result, with the clinical detail behind a toggle
function ResultCard({ taken }) {
  const [showDetail, setShowDetail] = useState(false)
  const label = taken.kind === "consult" ? "Consultant" : taken.label

  return (
    <article className="rounded-lg border border-accent/40 bg-field p-4">
      <p className="text-xs uppercase tracking-wider text-accent">{label}</p>
      <h3 className="my-1 font-semibold">{taken.resultTitle}</h3>
      <p className="whitespace-pre-wrap text-sm text-muted">
        {taken.resultBody}
      </p>
      {taken.resultMedicalDetail && (
        <>
          <button
            type="button"
            aria-expanded={showDetail}
            onClick={() => setShowDetail((shown) => !shown)}
            className="mt-2 text-xs text-accent-2 hover:underline"
          >
            {showDetail ? "− hide medical detail" : "+ show medical detail"}
          </button>
          {showDetail && (
            <p className="mt-2 whitespace-pre-wrap text-sm">
              {taken.resultMedicalDetail}
            </p>
          )}
        </>
      )}
    </article>
  )
}

// A not-yet-taken investigation as a button
function ActionButton({ action, disabled, onTake }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onTake(action)}
      className="flex w-full items-center justify-between gap-4 rounded-lg
        border border-dashed border-line p-4 text-left transition
        hover:border-accent disabled:cursor-not-allowed
        disabled:hover:border-line"
    >
      <span className="font-semibold">{action.label}</span>
      <span className="shrink-0 text-xs uppercase tracking-wider text-muted">
        Costs {costLabel(action.cost)}
      </span>
    </button>
  )
}

// Investigations in briefing order, then consult results.
// onTake(actionId) spends the action; playable = attempt still open.
export function Evidence({ menu, session, playable, busy, onTake }) {
  const [confirming, setConfirming] = useState(null)
  const taken = new Map(session.actions.map((a) => [a.id, a]))
  const investigations = menu.filter((a) => a.kind === "investigation")
  const consults = session.actions.filter((a) => a.kind === "consult")

  // Costly actions ask first; the rest go straight through
  const take = (action) =>
    action.cost >= CONFIRM_FROM ? setConfirming(action) : onTake(action.id)

  return (
    <div className="space-y-3">
      {investigations.map((action) =>
        taken.has(action.id) ? (
          <ResultCard key={action.id} taken={taken.get(action.id)} />
        ) : (
          <ActionButton
            key={action.id}
            action={action}
            onTake={take}
            disabled={!playable || busy || action.cost > session.movesRemaining}
          />
        ),
      )}
      {consults.map((consult) => (
        <ResultCard key={consult.id} taken={consult} />
      ))}
      <ConfirmDialog
        open={confirming !== null}
        title="Spend moves?"
        confirmLabel="Investigate"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          onTake(confirming.id)
          setConfirming(null)
        }}
      >
        {confirming &&
          `"${confirming.label}" costs ${costLabel(confirming.cost)} ` +
            `and part of your points. You have ` +
            `${costLabel(session.movesRemaining)} left.`}
      </ConfirmDialog>
    </div>
  )
}
