// Author:      Wajid Ali Saleem Chaudhry
// Description: The consultant's advice popping up at the bottom of the
//              screen; it is also kept on the evidence board. Escape
//              dismisses it without moving focus.

import { useEffect } from "react"

// Shown when consult is set; onDismiss hides it
export function ConsultPopup({ consult, onDismiss }) {
  useEffect(() => {
    if (!consult) return undefined
    // Escape in an open dialog belongs to the dialog
    const close = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (!document.querySelector("dialog[open]")) onDismiss()
    }
    // On window, so it runs after any menu on the page has claimed it
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [consult, onDismiss])

  // The status region stays on the page: screen readers often miss
  // one that arrives already filled (4.1.3)
  return (
    <div role="status">{consult && <Advice {...{ consult, onDismiss }} />}</div>
  )
}

// The visible card
function Advice({ consult, onDismiss }) {
  return (
    <div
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
        className="mt-3 inline-flex min-h-6 items-center font-mono text-xs
          text-muted hover:text-ink"
      >
        dismiss ↓
      </button>
    </div>
  )
}
