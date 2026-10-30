// Author:      Wajid Ali Saleem Chaudhry
// Description: "Make your accusation" from the mockup — pick a cause
//              and a confidence as chips, confirm, submit.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { CONFIDENCE } from "./format.js"

// A radio button that looks like the mockup's selectable chip
function Chip({ name, value, checked, onChange, children }) {
  return (
    <label
      className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm
        transition has-[:focus-visible]:outline-2
        has-[:focus-visible]:outline-accent ${
          checked
            ? "border-accent bg-accent/10 text-accent"
            : "border-line bg-field text-muted hover:border-accent " +
              "hover:text-accent"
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
      className="rounded-xl border border-line bg-panel p-5"
    >
      <h2 id="accuse-heading" className="font-serif text-lg">
        Make your accusation
      </h2>
      <p className="mb-4 text-sm text-muted">
        What is causing {firstName}&apos;s symptoms? Choose when ready —
        submitting ends this attempt.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          setConfirming(true)
        }}
        className="space-y-4"
      >
        <fieldset>
          <legend className="sr-only">Cause</legend>
          <div className="flex flex-wrap gap-2">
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
          <legend className="mb-2 text-sm">How sure are you?</legend>
          <div className="flex flex-wrap gap-2">
            {CONFIDENCE.map((level) => (
              <Chip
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
          className="w-full rounded-lg bg-accent py-2.5 font-semibold
            text-on-accent transition hover:opacity-90
            disabled:cursor-not-allowed disabled:opacity-50"
        >
          Submit accusation →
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
