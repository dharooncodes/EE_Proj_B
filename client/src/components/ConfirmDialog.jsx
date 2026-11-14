// Author:      Wajid Ali Saleem Chaudhry
// Description: "Are you sure?" modal for steps that cannot be undone
//              (submitting, revealing, costly moves).

import { SECONDARY_BUTTON } from "./buttonStyle.js"
import { Modal } from "./Modal.jsx"

// Shown while open; onConfirm runs on the confirm button only
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  onConfirm,
  onCancel,
}) {
  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <div className="mb-6 text-sm text-muted">{children}</div>
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onCancel} className={SECONDARY_BUTTON}>
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-extrabold
            uppercase tracking-widest text-on-accent transition
            hover:bg-accent-hover"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
