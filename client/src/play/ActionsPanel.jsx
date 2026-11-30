// Author:      Wajid Ali Saleem Chaudhry
// Description: Left panel — investigation actions to spend moves on,
//              then the senior consultant's free hints.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { PanelHeading } from "../components/PanelHeading.jsx"
import { costLabel } from "./format.js"

const CONFIRM_FROM = 2 // ask before actions costing this many moves

// One investigation: name and cost, or a tick once taken
function ActionButton({ action, used, disabled, onTake }) {
  return (
    <button
      type="button"
      disabled={disabled || used}
      onClick={() => onTake(action)}
      className="flex w-full items-center justify-between gap-3 rounded-xl
        border border-line-strong bg-field px-3.5 py-3.5 text-left
        font-bold transition enabled:hover:border-accent
        disabled:cursor-not-allowed disabled:border-line
        disabled:bg-transparent disabled:font-normal disabled:text-muted"
    >
      <span>{action.label}</span>
      {used ? (
        <span className="text-accent">
          <span aria-hidden="true">✓</span>
          <span className="sr-only">(used)</span>
        </span>
      ) : (
        <span className="shrink-0 font-mono text-sm font-normal text-muted">
          {costLabel(action.cost)}
        </span>
      )}
    </button>
  )
}

// Investigations, then the consultant's hints
export function ActionsPanel({ briefing, session, playable, action }) {
  const [confirming, setConfirming] = useState(null)
  const taken = new Set(session.actions.map((a) => a.id))
  const investigations = briefing.actions.filter(
    (a) => a.kind === "investigation",
  )
  const consults = briefing.actions.filter((a) => a.kind === "consult")
  const hintsLeft = session.hintLimit - session.hintsUsed
  // A result arriving now is read out (4.1.3); ones already there
  // when the page opened are not, and the popup reads a consultant's
  const [atStart] = useState(session.actions.length)
  const newest =
    session.actions.length > atStart ? session.actions.at(-1) : null
  const latest = newest?.kind === "consult" ? null : newest

  // Costly actions ask first; the rest go straight through
  const take = (item) =>
    item.cost >= CONFIRM_FROM ? setConfirming(item) : action.take(item.id)

  return (
    <div className="space-y-6">
      <p role="status" className="sr-only">
        {latest && `${latest.label}: added to your evidence`}
      </p>
      <section aria-labelledby="actions-heading" className="space-y-2">
        <PanelHeading id="actions-heading">Investigate</PanelHeading>
        {investigations.map((item) => (
          <ActionButton
            key={item.id}
            action={item}
            used={taken.has(item.id)}
            onTake={take}
            disabled={
              !playable ||
              action.isPending ||
              item.cost > session.movesRemaining
            }
          />
        ))}
      </section>

      <section aria-labelledby="assist-heading" className="space-y-2">
        <PanelHeading id="assist-heading">Ask for help</PanelHeading>
        {consults.map((consult) => (
          <button
            key={consult.id}
            type="button"
            disabled={
              !playable ||
              action.isPending ||
              hintsLeft <= 0 ||
              taken.has(consult.id)
            }
            onClick={() => action.take(consult.id)}
            className="w-full rounded-xl border-2 border-accent px-3.5 py-3.5
              text-left transition enabled:hover:bg-accent/10
              disabled:cursor-not-allowed disabled:border-line-strong"
          >
            <span className="block font-extrabold text-accent">
              {consult.label.replace(/^Consult\s+/i, "")}
            </span>
            <span className="mt-0.5 block text-xs text-muted">
              {taken.has(consult.id)
                ? "Consulted — advice is on the evidence board"
                : `Senior consultant · ${hintsLeft} free hint` +
                  (hintsLeft === 1 ? "" : "s") +
                  " remaining"}
            </span>
          </button>
        ))}
      </section>

      <ConfirmDialog
        open={confirming !== null}
        title="Spend moves?"
        confirmLabel="Investigate"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          action.take(confirming.id)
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
