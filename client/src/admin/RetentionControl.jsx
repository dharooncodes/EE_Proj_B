// Author:      Wajid Ali Saleem Chaudhry
// Description: A university's idle-account deletion period in the
//              command centre (H7): shows it, and a dialog to set the
//              university's own period or go back to the default.

import { useId, useState } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { Modal } from "../components/Modal.jsx"
import { errorText } from "../lib/errors.js"
import { IDLE_DAYS_MAX, IDLE_DAYS_MIN, periodText } from "../lib/retention.js"
import { useSetRetention } from "./adminApi.js"

const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const PRIMARY = `${BUTTON} bg-accent text-on-accent hover:bg-accent-hover`
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`

// The form inside the dialog; mounted afresh each time it opens
function RetentionForm({ org, onClose }) {
  const save = useSetRetention()
  const [days, setDays] = useState(String(org.effectiveIdleDays))
  const inputId = useId()
  const hintId = useId()
  const value = Number(days)
  const valid =
    Number.isInteger(value) && value >= IDLE_DAYS_MIN && value <= IDLE_DAYS_MAX
  const changed = value !== org.effectiveIdleDays
  const shorter = valid && value < org.effectiveIdleDays

  // Save a period (null = platform default), then close
  const send = (idleDays) =>
    save.mutate({ orgId: org.id, idleDays }, { onSuccess: onClose })

  // Submit the typed number of days
  const submit = (event) => {
    event.preventDefault()
    if (valid && changed) send(value)
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="space-y-1">
        <label htmlFor={inputId} className="block text-sm font-semibold">
          Days without activity before an account is deleted
        </label>
        <p id={hintId} className="text-xs text-muted">
          Between {IDLE_DAYS_MIN} and {IDLE_DAYS_MAX} days (1 to 6 years).
          Changing it cancels warnings already sent to members; they are warned
          again if still due.
        </p>
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={IDLE_DAYS_MIN}
          max={IDLE_DAYS_MAX}
          value={days}
          aria-describedby={hintId}
          aria-invalid={!valid}
          onChange={(event) => setDays(event.target.value)}
          className={`${FIELD_CLASS} max-w-36`}
        />
      </div>
      <p role="status" className="text-sm text-danger">
        {shorter &&
          "This is shorter than now. Members already idle long enough are " +
            "warned on the next run and deleted once the notice ends."}
      </p>
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(save.error)}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-3">
        {org.retentionIdleDays !== null && (
          <button
            type="button"
            disabled={save.isPending}
            onClick={() => send(null)}
            className={`${SECONDARY} mr-auto`}
          >
            Use platform default
          </button>
        )}
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
        <button
          type="submit"
          disabled={!valid || !changed || save.isPending}
          className={PRIMARY}
        >
          Save period
        </button>
      </div>
    </form>
  )
}

// The period in force, marked default or custom, and a button to edit
export function RetentionControl({ org }) {
  const [editing, setEditing] = useState(false)
  const own = org.retentionIdleDays !== null
  return (
    <div className="flex items-center gap-2">
      <span>
        {periodText(org.effectiveIdleDays)}
        <span className="block text-xs text-muted">
          {own ? "Own period" : "Default"}
        </span>
      </span>
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`Change retention for ${org.name}`}
        className={SECONDARY}
      >
        Change
      </button>
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title={`Data retention for ${org.name}`}
      >
        {editing && (
          <RetentionForm org={org} onClose={() => setEditing(false)} />
        )}
      </Modal>
    </div>
  )
}
