// Author:      Wajid Ali Saleem Chaudhry
// Description: "Your verdict" — pick a cause (tiles) and a confidence
//              (pills), confirm, submit.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { CONFIDENCE } from "./format.js"

// Unselected / selected looks for the two kinds of radio chip
const LOOKS = {
  tile: {
    base: "rounded-xl px-4 py-3.5 font-bold",
    off: "border border-line-strong bg-field hover:border-accent",
    on: "border-2 border-accent bg-accent/10 font-extrabold text-accent",
  },
  pill: {
    base: "rounded-full px-4 py-2 text-sm",
    off: "border border-line-strong hover:border-accent",
    on: "border border-ink bg-ink font-bold text-page",
  },
}

// A radio button styled as a selectable tile or pill
function Chip({ look = "tile", name, value, checked, onChange, children }) {
  const style = LOOKS[look]
  return (
    <label
      className={`cursor-pointer transition has-[:focus-visible]:outline-2
        has-[:focus-visible]:outline-offset-2
        has-[:focus-visible]:outline-ring ${style.base} ${
          checked ? style.on : style.off
        }`}
    >
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        onChange={() => onChange(value)}
        className="sr-only"
      />
      {children}
    </label>
  )
}

// The accusation form; onSubmit({ hypothesisCategoryId, confidence })
export function Accusation({ patientName, categories, busy, onSubmit }) {
  const [categoryId, setCategoryId] = useState(null)
  const [confidence, setConfidence] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const category = categories.find((c) => c.id === categoryId)
  const confidenceLabel = CONFIDENCE.find((c) => c.value === confidence)?.label
  const firstName = patientName.split(" ")[0]

  return (
    <section
      aria-labelledby="accuse-heading"
      className="rounded-2xl border border-line bg-panel p-5 sm:p-6"
    >
      <h2 id="accuse-heading" className="font-serif text-3xl font-black">
        Your verdict
      </h2>
      <p className="mt-1 text-sm text-muted">
        Submitting ends this attempt, so choose when you are ready.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          setConfirming(true)
        }}
        className="mt-5 space-y-5"
      >
        <fieldset>
          <legend className="mb-3 text-ink-2">
            What is causing {firstName}&apos;s symptoms?
          </legend>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {categories.map((c) => (
              <Chip
                key={c.id}
                name="cause"
                value={c.id}
                checked={categoryId === c.id}
                onChange={setCategoryId}
              >
                {c.name}
              </Chip>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-3 text-ink-2">How sure are you?</legend>
          <div className="flex flex-wrap gap-2">
            {CONFIDENCE.map((level) => (
              <Chip
                look="pill"
                key={level.value}
                name="confidence"
                value={level.value}
                checked={confidence === level.value}
                onChange={setConfidence}
              >
                {level.label}
              </Chip>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">
            Certain scores more if right, but a confident miss costs a retry.
          </p>
        </fieldset>
        <button
          type="submit"
          disabled={busy || !categoryId || !confidence}
          className="cta-glow w-full rounded-xl bg-accent py-4 font-extrabold
            uppercase tracking-widest text-on-accent transition
            hover:bg-accent-hover disabled:cursor-not-allowed
            disabled:opacity-50 disabled:shadow-none sm:w-auto sm:px-8"
        >
          Submit verdict
        </button>
      </form>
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
    </section>
  )
}
