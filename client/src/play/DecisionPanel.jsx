// Author:      Wajid Ali Saleem Chaudhry
// Description: Right panel — moves and points left, the free hints,
//              the (not yet available) ARIA assistant and the diagnosis.

import { useId, useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { PanelHeading } from "../components/PanelHeading.jsx"
import { CONFIDENCE } from "./format.js"

// --- Progress ---

// Labelled bar: value out of max
function Meter({ label, value, max }) {
  return (
    <div>
      <div
        className="mb-1 flex justify-between text-xs uppercase
          tracking-wider"
      >
        <span className="text-muted">{label}</span>
        <span className="font-bold text-accent">
          {value} / {max}
        </span>
      </div>
      <meter
        aria-label={label}
        min={0}
        max={max}
        value={value}
        className="h-2 w-full"
      />
    </div>
  )
}

// --- Assistance ---

// Free consultant hints, then ARIA (shown, but off until FR-10)
function Assistance({ consults, session, playable, action }) {
  const hintsLeft = session.hintLimit - session.hintsUsed
  const taken = new Set(session.actions.map((a) => a.id))

  return (
    <div className="space-y-2">
      <PanelHeading className="">Assistance</PanelHeading>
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
          className="w-full rounded-lg border border-accent-2 p-3 text-left
            transition hover:bg-accent-2/10 disabled:cursor-not-allowed
            disabled:border-line"
        >
          <span className="block font-semibold">{consult.label}</span>
          <span className="block text-xs text-muted">
            {taken.has(consult.id)
              ? "Consulted — see the Data tab"
              : `Free hint · ${hintsLeft} left`}
          </span>
        </button>
      ))}
      <div
        className="rounded-lg border border-dashed border-line p-3"
        aria-disabled="true"
      >
        <p className="font-semibold">ARIA</p>
        <p className="text-xs text-muted">
          AI assistant — coming soon. Questions will cost 2 moves.
        </p>
      </div>
    </div>
  )
}

// --- Diagnosis ---

// Category + confidence, confirmed before it is sent
function DiagnosisForm({ categories, busy, onSubmit }) {
  const [categoryId, setCategoryId] = useState("")
  const [confidence, setConfidence] = useState("")
  const [confirming, setConfirming] = useState(false)
  const selectId = useId()
  const category = categories.find((c) => c.id === categoryId)
  const confidenceLabel = CONFIDENCE.find((c) => c.value === confidence)?.label

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        setConfirming(true)
      }}
      className="space-y-3"
    >
      <PanelHeading className="">Your diagnosis</PanelHeading>
      <div>
        <label htmlFor={selectId} className="mb-1 block text-sm">
          What is causing the symptoms?
        </label>
        <select
          id={selectId}
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
          required
          className="w-full rounded border border-line bg-field p-2
            text-ink outline-none focus:border-accent"
        >
          <option value="">Choose a category…</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm">How sure are you?</legend>
        <div className="space-y-1">
          {CONFIDENCE.map((level) => (
            <label key={level.value} className="flex items-center gap-2">
              <input
                type="radio"
                name="confidence"
                value={level.value}
                checked={confidence === level.value}
                onChange={() => setConfidence(level.value)}
                required
                className="accent-accent"
              />
              <span className="text-sm">{level.label}</span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted">
          Certain scores more if right, but a confident miss costs a retry.
        </p>
      </fieldset>
      <button
        type="submit"
        disabled={busy}
        className="w-full rounded bg-accent py-2 font-semibold uppercase
          tracking-wider text-on-accent hover:opacity-90
          disabled:opacity-50"
      >
        Submit diagnosis
      </button>
      <ConfirmDialog
        open={confirming}
        title="Submit diagnosis?"
        confirmLabel="Submit"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false)
          onSubmit({ hypothesisCategoryId: categoryId, confidence })
        }}
      >
        {category &&
          `${category.name}, ${confidenceLabel?.toLowerCase()}. ` +
            "This ends the attempt — you can't take it back."}
      </ConfirmDialog>
    </form>
  )
}

// --- Panel ---

// Progress, assistance and the diagnosis form (while playable)
export function DecisionPanel({
  briefing,
  session,
  categories,
  playable,
  action,
  submit,
}) {
  const consults = briefing.actions.filter((a) => a.kind === "consult")

  return (
    <section aria-label="Decision panel" className="space-y-6">
      <div className="space-y-3">
        <Meter
          label="Moves left"
          value={session.movesRemaining}
          max={session.startingMoves}
        />
        <Meter
          label="Points available"
          value={session.pointsRemaining}
          max={session.startingPoints}
        />
        <p className="text-xs text-muted">Attempt {session.attempt} of 3</p>
      </div>
      {playable && (
        <>
          <Assistance
            consults={consults}
            session={session}
            playable={playable}
            action={action}
          />
          <DiagnosisForm
            categories={categories}
            busy={submit.isPending}
            onSubmit={submit.mutate}
          />
        </>
      )}
    </section>
  )
}
