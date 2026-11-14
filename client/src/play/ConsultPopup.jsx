// Author:      Wajid Ali Saleem Chaudhry
// Description: The consultant's advice popping up at the bottom of the
//              screen; it is also kept on the evidence board.

// Shown when consult is set; onDismiss hides it
export function ConsultPopup({ consult, onDismiss }) {
  if (!consult) return null

  return (
    <div
      role="status"
      className="fixed bottom-6 left-1/2 z-40 w-[90%] max-w-lg
        -translate-x-1/2 rounded-2xl border-2 border-accent bg-panel p-5
        shadow-2xl shadow-black/60"
    >
      <p
        className="mb-2 font-mono text-xs uppercase tracking-wider
          text-accent"
      >
        {consult.label.replace(/^Consult\s+/i, "")} — senior consultant
      </p>
      <p className="whitespace-pre-wrap text-sm italic leading-relaxed">
        {consult.resultBody}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        className="mt-3 font-mono text-xs text-muted hover:text-ink"
      >
        dismiss ↓
      </button>
    </div>
  )
}
