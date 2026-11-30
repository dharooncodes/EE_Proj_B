// Author:      Wajid Ali Saleem Chaudhry
// Description: Pronouns section — common choices, writing your own,
//              or not showing any. Shown next to the name.

import { useId, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { errorText } from "../lib/errors.js"
import { useUpdatePronouns } from "./profile.js"

const PANEL = "space-y-4 rounded-2xl border border-line bg-panel p-6"
const PRESETS = ["she/her", "he/him", "they/them"]
const MAX_PRONOUNS = 20 // matches the database

// Which radio a saved value selects: a preset, "own" or "none"
const choiceFor = (pronouns) =>
  !pronouns ? "none" : PRESETS.includes(pronouns) ? pronouns : "own"

// Radio choices plus a text box for "Write my own"
export function PronounsForm({ profile }) {
  const update = useUpdatePronouns()
  const [choice, setChoice] = useState(choiceFor(profile.pronouns))
  const [own, setOwn] = useState(
    choiceFor(profile.pronouns) === "own" ? profile.pronouns : "",
  )
  const ownId = useId()
  const options = [
    ...PRESETS.map((p) => [p, p]),
    ["own", "Write my own"],
    ["none", "Don't show"],
  ]

  // Save the chosen preset, the typed text, or nothing
  const submit = (event) => {
    event.preventDefault()
    const value =
      choice === "none" ? null : choice === "own" ? own.trim() || null : choice
    update.mutate(value)
  }

  return (
    <form onSubmit={submit} className={PANEL}>
      <h2 className="font-serif text-2xl font-bold">Pronouns</h2>
      <fieldset>
        <legend className="text-sm text-muted">
          Optional. Shown next to your name.
        </legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {options.map(([value, label]) => (
            <label
              key={value}
              className={`flex min-h-11 cursor-pointer items-center gap-2
                rounded-full border px-4 text-sm transition
                has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring
                ${
                  choice === value
                    ? "border-accent-2-ink bg-accent-2-soft font-bold text-ink"
                    : "border-line-strong text-ink-2 hover:border-accent"
                }`}
            >
              <input
                type="radio"
                name="pronouns"
                value={value}
                checked={choice === value}
                onChange={() => setChoice(value)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {choice === "own" && (
        <div>
          <label htmlFor={ownId} className="mb-1 block text-sm text-muted">
            Your pronouns
          </label>
          <input
            id={ownId}
            value={own}
            maxLength={MAX_PRONOUNS}
            onChange={(event) => setOwn(event.target.value)}
            className={`${FIELD_CLASS} max-w-xs`}
          />
        </div>
      )}
      <div className="flex items-center gap-4">
        <button
          type="submit"
          aria-label="Save pronouns"
          disabled={update.isPending}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-bold
            uppercase tracking-widest text-on-accent disabled:opacity-50"
        >
          Save
        </button>
        <p role="status" className="text-sm text-muted">
          {update.isSuccess && "Saved."}
        </p>
      </div>
      {update.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(update.error)}
        </p>
      )}
    </form>
  )
}
