// Author:      Wajid Ali Saleem Chaudhry
// Description: The disclaimer text, a link-style button that opens it
//              in a modal, and the strip on case screens (S22).

import { useState } from "react"
import {
  DISCLAIMER_PARAGRAPHS,
  DISCLAIMER_SHORT,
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

// Always-visible, one-line disclaimer across the top of a case screen
export function DisclaimerStrip() {
  return (
    <div className="border-b border-line bg-panel px-4 py-2 sm:px-10">
      {/* Not a <p>: the link brings its own <dialog> with it */}
      <div className="text-xs leading-relaxed text-ink-2">
        {DISCLAIMER_SHORT}{" "}
        <DisclaimerLink
          label="Read full disclaimer"
          className="font-bold underline"
        />
      </div>
    </div>
  )
}

// Button (labelled "Disclaimer" by default) that opens the full text
export function DisclaimerLink({ className = "", label = DISCLAIMER_TITLE }) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`underline-offset-2 hover:text-accent hover:underline
          ${className}`}
      >
        {label}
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
