// Author:      Wajid Ali Saleem Chaudhry
// Description: Simple loading and error placeholders for pages.

// Centred "Loading…" line, announced politely
export function Loading({ label = "Loading…" }) {
  return (
    <p role="status" className="m-auto p-6 text-muted">
      {label}
    </p>
  )
}

// Centred error message with an optional retry button
export function LoadError({ message, onRetry }) {
  return (
    <div role="alert" className="m-auto p-6 text-center">
      <p className="mb-4 text-danger">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-line-strong px-4 py-2 text-sm
            font-bold uppercase tracking-widest text-ink-2 transition
            hover:border-accent hover:text-ink"
        >
          Try again
        </button>
      )}
    </div>
  )
}
