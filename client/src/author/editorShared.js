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

// The case's own fields, worded as their inputs are labelled
const FIELD_NAMES = {
  title: "Title",
  summary: "Summary",
  disciplineId: "Discipline",
  difficulty: "Difficulty",
  visibility: "Who can play it",
  patientName: "Patient name",
  patientAge: "Age",
  patientSex: "Sex",
  patientOccupation: "Occupation",
  correctCategoryId: "Correct answer",
  startingMoves: "Starting moves",
  hintLimit: "Free hints",
}

// Each list: its name, one row's name, and its row fields' labels
const LIST_NAMES = {
  history: {
    all: "History sections",
    row: "History section",
    fields: { section: "Heading", body: "Text" },
  },
  vitals: {
    all: "Vital signs",
    row: "Vital sign",
    fields: { label: "Label", value: "Value", unit: "Unit" },
  },
  timeline: {
    all: "Timeline",
    row: "Event",
    fields: {
      source: "Who",
      storyDay: "Day",
      storyTime: "Time",
      body: "What happened",
    },
  },
  actions: {
    all: "Investigations & consults",
    row: "Action",
    fields: {
      kind: "Kind",
      label: "Label",
      cost: "Cost in moves",
      resultTitle: "Result title",
      resultBody: "Result",
      resultMedicalDetail: "Medical detail",
    },
  },
  symptoms: {
    all: "Symptoms",
    row: "Symptom",
    fields: {
      name: "Name",
      revealedBy: "Revealed by",
      isKeySymptom: "Key symptom",
    },
  },
}

// A field path in words: "actions[1].cost" -> "Action 2: Cost in
// moves". An unknown path is shown as it is.
export function problemLabel(path) {
  // Own keys only: "constructor" is not a field name
  const own = (names, key) =>
    Object.hasOwn(names, key) ? names[key] : undefined
  const [, root, index, field] =
    path.match(/^(\w+)(?:\[(\d+)\])?(?:\.(\w+))?$/) ?? []
  const list = own(LIST_NAMES, root)
  if (!list) return own(FIELD_NAMES, root) ?? path
  if (index === undefined) return list.all
  const row = `${list.row} ${Number(index) + 1}`
  return field ? `${row}: ${own(list.fields, field) ?? field}` : row
}

// What every editor control needs: the form state and dispatch,
// problems by path, and the locks (not a draft; played; saving)
export const EditorContext = createContext({
  problems: new Map(),
  readOnly: false,
  played: false,
  saving: false,
})
