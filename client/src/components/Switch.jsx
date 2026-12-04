// Author:      Wajid Ali Saleem Chaudhry
// Description: An on/off switch with a visible label and help text.

// Labelled switch; id prefixes the label and help element ids. busy
// ignores clicks while a save is in flight without disabling the
// button, which would throw keyboard focus back to the page.
export function Switch({
  id,
  label,
  help,
  on,
  onChange,
  disabled = false,
  busy = false,
}) {
  return (
    <div className="flex items-center justify-between gap-5">
      <div className="min-w-0">
        <p id={`${id}-label`} className="font-bold">
          {label}
        </p>
        <p id={`${id}-help`} className="mt-1 text-sm text-muted">
          {help}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        disabled={disabled}
        aria-disabled={busy || undefined}
        onClick={() => !busy && onChange(!on)}
        className={`relative h-8 w-14 shrink-0 rounded-full border transition
          disabled:opacity-50 aria-disabled:opacity-50
          ${on ? "border-accent bg-accent" : "border-control-line bg-field"}`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-6 w-6 rounded-full transition-[left]
            ${on ? "left-7 bg-on-accent" : "left-0.5 bg-ink"}`}
        />
      </button>
    </div>
  )
}
