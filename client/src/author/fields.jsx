// Author:      Wajid Ali Saleem Chaudhry
// Description: Form controls for the case editor. Each is named by
//              its API field path, so a problem from the server finds
//              its input (id, message, aria-invalid) without mapping.

import { useContext } from "react"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { fieldId } from "./caseDoc.js"
import { EditorContext } from "./editorShared.js"

// Look of locked text. Not faded: unlike disabled fields, read-only
// ones must still meet the contrast minimum
const LOCKED = "read-only:enabled:border-dashed read-only:enabled:text-ink-2"

// The problem for path and the ids that tie it to its input
function useFieldState(path) {
  const { problems, readOnly, saving } = useContext(EditorContext)
  const id = fieldId(path)
  const problem = problems.get(path)
  return {
    id,
    problem,
    // Nothing changes while a save is on its way: the reply replaces
    // the form, and edits typed meanwhile would be lost
    readOnly: readOnly || saving,
    saving,
    describedBy: problem ? `${id}-problem` : undefined,
  }
}

// Label above, problem below, control in between
function FieldFrame({ id, label, hint, problem, children }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {children}
      {problem && (
        <p id={`${id}-problem`} className="text-sm text-danger">
          {problem}
        </p>
      )}
    </div>
  )
}

// Text input or text area (multiline) for one field path
export function TextField({
  path,
  label,
  value,
  onChange,
  hint,
  multiline = false,
  disabled = false,
  ...rest
}) {
  const field = useFieldState(path)
  const Control = multiline ? "textarea" : "input"
  return (
    <FieldFrame {...field} label={label} hint={hint}>
      <Control
        id={field.id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        // A locked case's text can still be focused, selected and copied
        readOnly={field.readOnly}
        disabled={disabled || field.saving}
        aria-invalid={field.problem ? true : undefined}
        aria-describedby={field.describedBy}
        rows={multiline ? 3 : undefined}
        className={`${FIELD_CLASS} ${LOCKED} disabled:opacity-60`}
        {...rest}
      />
    </FieldFrame>
  )
}

// Drop-down for one field path; options are [value, label] pairs
export function SelectField({
  path,
  label,
  value,
  onChange,
  options,
  hint,
  disabled = false,
}) {
  const field = useFieldState(path)
  return (
    <FieldFrame {...field} label={label} hint={hint}>
      <select
        id={field.id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled || field.readOnly}
        aria-invalid={field.problem ? true : undefined}
        aria-describedby={field.describedBy}
        className={`${FIELD_CLASS} disabled:opacity-60`}
      >
        {options.map(([optionValue, optionLabel]) => (
          <option key={optionValue} value={optionValue}>
            {optionLabel}
          </option>
        ))}
      </select>
    </FieldFrame>
  )
}

// Checkbox with its label beside it
export function CheckField({ path, label, checked, onChange, disabled }) {
  const field = useFieldState(path)
  return (
    <div className="space-y-1">
      <label
        htmlFor={field.id}
        className="flex items-center gap-2 text-sm font-semibold"
      >
        <input
          id={field.id}
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          disabled={disabled || field.readOnly}
          aria-describedby={field.describedBy}
          className="h-4 w-4 accent-[var(--accent)]"
        />
        {label}
      </label>
      {field.problem && (
        <p id={field.describedBy} className="text-sm text-danger">
          {field.problem}
        </p>
      )}
    </div>
  )
}
