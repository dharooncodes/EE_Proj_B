// Author:      Wajid Ali Saleem Chaudhry
// Description: Accessible modal on the native <dialog> — focus is
//              trapped, Escape closes it and focus returns afterwards.

import { useEffect, useId, useRef } from "react"

// Modal shown while open is true; onClose runs on Escape or ×.
// describedBy = the id of text to read out with the title.
export function Modal({ open, onClose, title, describedBy, children }) {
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
      aria-describedby={describedBy}
      // Escape: let the parent decide, so `open` stays the only truth
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="m-auto w-full max-w-md rounded-2xl border
        border-line-strong bg-panel p-8 text-left text-ink shadow-2xl
        shadow-black/40"
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id={titleId} className="font-serif text-2xl font-bold">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="-m-2 inline-flex min-h-10 min-w-10 items-center
            justify-center text-2xl leading-none text-muted
            hover:text-accent"
        >
          &times;
        </button>
      </div>
      {open && children}
    </dialog>
  )
}
