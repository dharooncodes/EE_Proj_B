// Author:      Wajid Ali Saleem Chaudhry
// Description: "Are you sure?" modal for steps that cannot be undone
//              (submitting, revealing, costly moves).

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
        <button
          type="button"
          onClick={onCancel}
          className="rounded border border-line px-4 py-2 text-sm
            uppercase tracking-wider hover:text-accent"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="rounded bg-accent px-4 py-2 text-sm font-semibold
            uppercase tracking-wider text-on-accent hover:opacity-90"
        >
          {confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
