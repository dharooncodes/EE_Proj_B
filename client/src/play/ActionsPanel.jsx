// Author:      Wajid Ali Saleem Chaudhry
// Description: Left panel from the mockup — investigation actions to
//              spend moves on, then assistance (consultant, ARIA).

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { PanelHeading } from "../components/PanelHeading.jsx"
import { costLabel } from "./format.js"
import { actionIcon } from "./icons.js"

const CONFIRM_FROM = 2 // ask before actions costing this many moves

// One investigation: icon, name, cost; "Used" once taken
function ActionButton({ action, used, disabled, onTake }) {
  return (
    <button
      type="button"
      disabled={disabled || used}
      onClick={() => onTake(action)}
      className="group relative w-full overflow-hidden rounded-lg border
        border-line bg-panel px-4 py-3 text-left transition
        enabled:hover:translate-x-0.5 enabled:hover:border-accent
        disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-1 bg-accent opacity-0
          transition group-enabled:group-hover:opacity-100"
      />
      {used && (
        <span
          className="absolute right-3 top-2 font-mono text-[0.65rem]
            tracking-widest text-muted"
        >
          USED
        </span>
      )}
      <span aria-hidden="true" className="mb-1 block text-lg">
        {actionIcon(action.label)}
      </span>
      <span className="block text-sm font-semibold">{action.label}</span>
      <span className="block font-mono text-xs text-muted">
        Costs <span className="text-warn">{costLabel(action.cost)}</span>
      </span>
    </button>
  )
}

// Investigations, consultant hints and the (disabled) ARIA assistant
export function ActionsPanel({ briefing, session, playable, action }) {
  const [confirming, setConfirming] = useState(null)
  const taken = new Set(session.actions.map((a) => a.id))
  const investigations = briefing.actions.filter(
    (a) => a.kind === "investigation",
  )
  const consults = briefing.actions.filter((a) => a.kind === "consult")
  const hintsLeft = session.hintLimit - session.hintsUsed

  // Costly actions ask first; the rest go straight through
  const take = (item) =>
    item.cost >= CONFIRM_FROM ? setConfirming(item) : action.take(item.id)

  return (
    <div className="space-y-6">
      <section aria-labelledby="actions-heading" className="space-y-2">
        <PanelHeading id="actions-heading" ruled>
          Investigation actions
        </PanelHeading>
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
        <PanelHeading id="assist-heading" ruled>
          Assistance
        </PanelHeading>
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
            className="w-full rounded-lg border border-warn/40 bg-warn/5
              px-4 py-3 text-left transition enabled:hover:bg-warn/10
              disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="block text-sm font-semibold text-warn">
              {consult.label.replace(/^Consult\s+/i, "")}
            </span>
            <span className="block text-xs text-muted">
              {taken.has(consult.id)
                ? "Consulted — advice is on the evidence board"
                : `Senior consultant · ${hintsLeft} free hint` +
                  (hintsLeft === 1 ? "" : "s") +
                  " remaining"}
            </span>
          </button>
        ))}
        <div
          aria-disabled="true"
          className="rounded-lg border border-dashed border-accent/40
            bg-accent/5 px-4 py-3"
        >
          <span className="block text-sm font-semibold text-accent">ARIA</span>
          <span className="block text-xs text-muted">
            AI assistant — coming soon. Yes/no questions will cost 2 moves.
          </span>
        </div>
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
