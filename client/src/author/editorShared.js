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

// Editor sections in order: id, heading, the case fields and lists it
// owns (so a problem can be traced to its section), and whether it has
// been started (for the sidebar tick)
export const SECTIONS = [
  {
    id: "basics",
    title: "Basics",
    fields: ["title", "summary", "disciplineId", "difficulty", "visibility"],
    started: (s) => s.title.trim() !== "",
  },
  {
    id: "patient",
    title: "Patient & vitals",
    fields: [
      "patientName",
      "patientAge",
      "patientSex",
      "patientOccupation",
      "vitals",
    ],
    started: (s) => s.patientName.trim() !== "",
  },
  {
    id: "history",
    title: "History",
    fields: ["history"],
    started: (s) => s.history.length > 0,
  },
  {
    id: "timeline",
    title: "Timeline",
    fields: ["timeline"],
    started: (s) => s.timeline.length > 0,
  },
  {
    id: "actions",
    title: "Investigations & consults",
    fields: ["actions"],
    started: (s) => s.actions.length > 0,
  },
  {
    id: "symptoms",
    title: "Symptoms",
    fields: ["symptoms"],
    started: (s) => s.symptoms.length > 0,
  },
  {
    id: "answer",
    title: "Answer & rules",
    fields: ["correctCategoryId", "startingMoves", "hintLimit"],
    started: (s) => Boolean(s.correctCategoryId),
  },
]

// Section owning an API field path: "actions[1].cost" -> "actions".
// Unknown paths (whole-case problems) land on Basics.
export function sectionOf(path) {
  const root = path.split(/[.[]/)[0]
  return (
    SECTIONS.find((section) => section.fields.includes(root))?.id ?? "basics"
  )
}

// What every editor control needs: the form state and dispatch,
// problems by path, and the locks (not a draft; played; saving)
export const EditorContext = createContext({
  problems: new Map(),
  readOnly: false,
  played: false,
  saving: false,
})
