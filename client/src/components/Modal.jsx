// Author:      Wajid Ali Saleem Chaudhry
// Description: Accessible modal on the native <dialog> — focus is
//              trapped, Escape closes it and focus returns afterwards.

import { useEffect, useId, useRef } from "react"

// Modal shown while open is true; onClose runs on Escape or ×
export function Modal({ open, onClose, title, children }) {
  const ref = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // Escape: let the parent decide, so `open` stays the only truth
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="panel-glow m-auto w-full max-w-md rounded-xl border
        border-line bg-panel p-8 text-ink"
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id={titleId} className="font-serif text-xl tracking-wide">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-2xl leading-none text-muted hover:text-accent"
        >
          &times;
        </button>
      </div>
      {open && children}
    </dialog>
  )
}
