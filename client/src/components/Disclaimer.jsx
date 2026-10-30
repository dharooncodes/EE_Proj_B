// Author:      Wajid Ali Saleem Chaudhry
// Description: The disclaimer text, plus a link-style button that
//              opens it in a modal from any page (S22).

import { useState } from "react"
import {
  DISCLAIMER_PARAGRAPHS,
  DISCLAIMER_TITLE,
} from "../content/disclaimer.js"
import { Modal } from "./Modal.jsx"

// The disclaimer paragraphs as plain text
export function DisclaimerText() {
  return (
    <div className="space-y-3 text-sm leading-relaxed text-muted">
      {DISCLAIMER_PARAGRAPHS.map((text) => (
        <p key={text}>{text}</p>
      ))}
    </div>
  )
}

// "Disclaimer" button that opens the full text
export function DisclaimerLink({ className = "" }) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`underline-offset-2 hover:text-accent hover:underline
          ${className}`}
      >
        {DISCLAIMER_TITLE}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={DISCLAIMER_TITLE}
      >
        <DisclaimerText />
      </Modal>
    </>
  )
}
