// Author:      Wajid Ali Saleem Chaudhry
// Description: Confirm-with-a-tick modal for submitting or publishing a
//              case: the user must confirm it holds no identifiable
//              patient information (compliance C3; the server checks).

import { useId, useState } from "react"
import { SECONDARY_BUTTON } from "./buttonStyle.js"
import { Modal } from "./Modal.jsx"

export const ATTEST_TEXT =
  "This case contains no identifiable patient information. It is " +
  "fictional, or fully anonymised."

// Shown while open; onConfirm runs only once the box is ticked
export function AttestDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}) {
  const [ticked, setTicked] = useState(false)
  const boxId = useId()

  // Close and untick, so the next opening asks again
  const close = (callback) => {
    setTicked(false)
    callback()
  }

  return (
    <Modal open={open} onClose={() => close(onCancel)} title={title}>
      {children && <div className="mb-4 text-sm text-muted">{children}</div>}
      <div className="mb-6 flex items-start gap-2 text-sm">
        <input
          id={boxId}
          type="checkbox"
          checked={ticked}
          onChange={(event) => setTicked(event.target.checked)}
          className="mt-1 accent-accent"
        />
        <label htmlFor={boxId}>{ATTEST_TEXT}</label>
      </div>
      <div className="flex justify-end gap-3">
        <button
          type="button"
          onClick={() => close(onCancel)}
          className={SECONDARY_BUTTON}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => close(onConfirm)}
          disabled={!ticked}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-extrabold
            uppercase tracking-widest text-on-accent transition
            hover:bg-accent-hover disabled:opacity-50"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
