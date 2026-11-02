// Author:      Wajid Ali Saleem Chaudhry
// Description: Constants and the context shared by the authoring
//              components (kept apart so component files only export
//              components).

import { createContext } from "react"

export const STATUS_LABELS = {
  draft: "Draft",
  in_review: "In review",
  published: "Published",
}

// Editor sections in page order: [id, heading]
export const SECTIONS = [
  ["basics", "Basics"],
  ["patient", "Patient & vitals"],
  ["history", "History"],
  ["timeline", "Timeline"],
  ["actions", "Investigations & consults"],
  ["symptoms", "Symptoms"],
  ["answer", "Answer & rules"],
]

// What every editor control needs: the form state and dispatch,
// problems by path, and the locks (not a draft; played; saving)
export const EditorContext = createContext({
  problems: new Map(),
  readOnly: false,
  played: false,
  saving: false,
})
