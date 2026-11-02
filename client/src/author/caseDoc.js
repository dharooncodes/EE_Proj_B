// Author:      Wajid Ali Saleem Chaudhry
// Description: The case editor's form state — built from the server's
//              document, edited through a reducer, turned back into a
//              save body. Every row has a stable key: a stored row's
//              id, or "new-N" until it is saved.

// --- Shape ---

export const LISTS = ["history", "vitals", "timeline", "actions", "symptoms"]

// The case's own fields, as the API names them
export const CASE_FIELDS = [
  "title",
  "summary",
  "disciplineId",
  "difficulty",
  "visibility",
  "startingMoves",
  "hintLimit",
  "correctCategoryId",
  "patientName",
  "patientAge",
  "patientSex",
  "patientOccupation",
]

// Fields kept as numbers on the server (text while being typed)
const NUMBER_FIELDS = ["startingMoves", "hintLimit", "patientAge"]
const NUMBER_ROW_FIELDS = { timeline: ["storyDay"], actions: ["cost"] }

// A blank row of each list
export const BLANK_ROWS = {
  history: () => ({ section: "", body: "" }),
  vitals: () => ({ label: "", value: "", unit: "" }),
  timeline: () => ({
    source: "nurse",
    storyDay: "1",
    storyTime: "",
    body: "",
  }),
  actions: () => ({
    kind: "investigation",
    label: "",
    cost: "1",
    resultTitle: "",
    resultBody: "",
    resultMedicalDetail: "",
  }),
  symptoms: () => ({ name: "", isKeySymptom: false, revealedBy: "" }),
}

// Fields a played case may no longer change (mirrors the server)
export const LOCKED_WHEN_PLAYED = {
  case: ["correctCategoryId", "startingMoves", "hintLimit", "difficulty"],
  actions: ["kind", "cost"],
  symptoms: ["revealedBy", "isKeySymptom"],
}

let keyCounter = 0

// A key for a row the server hasn't seen yet (the API's key pattern)
export const newKey = () => `new-${++keyCounter}`

// --- To and from the API ---

// Values as the form shows them: null -> "", numbers -> text
function forForm(value) {
  if (value === null || value === undefined) return ""
  return typeof value === "number" ? String(value) : value
}

// A new case's starting state
export function emptyDocument() {
  return {
    title: "",
    summary: "",
    disciplineId: "",
    difficulty: "medium",
    visibility: "org",
    startingMoves: "10",
    hintLimit: "1",
    correctCategoryId: "",
    patientName: "",
    patientAge: "",
    patientSex: "",
    patientOccupation: "",
    history: [],
    vitals: [],
    timeline: [],
    actions: [],
    symptoms: [],
  }
}

// Form state from the server's document; stored rows keyed by id
export function fromServer(doc) {
  const state = {}
  for (const field of CASE_FIELDS) state[field] = forForm(doc[field])
  for (const list of LISTS) {
    state[list] = doc[list].map((row) => {
      const formRow = { key: row.id, id: row.id }
      for (const [field, value] of Object.entries(row)) {
        if (field !== "id") formRow[field] = forForm(value)
      }
      return formRow
    })
  }
  return state
}

// Blank text -> null for optional values
const orNull = (value) => (value === "" ? null : value)

// One row as the API wants it: an id if stored, else its key
function rowBody(list, row) {
  const { key, id, ...fields } = row
  const body = id ? { id } : { key }
  for (const [field, value] of Object.entries(fields)) {
    body[field] = NUMBER_ROW_FIELDS[list]?.includes(field)
      ? Number(value)
      : value
  }
  if (list === "timeline") body.storyTime = orNull(body.storyTime)
  if (list === "symptoms") body.revealedBy = orNull(body.revealedBy)
  return body
}

// The save body for the form state (version added by the caller)
export function toSaveBody(state) {
  const body = {}
  for (const field of CASE_FIELDS) {
    body[field] = NUMBER_FIELDS.includes(field)
      ? Number(state[field])
      : state[field]
  }
  body.correctCategoryId = orNull(body.correctCategoryId)
  body.patientOccupation = orNull(body.patientOccupation)
  for (const list of LISTS) {
    body[list] = state[list].map((row) => rowBody(list, row))
  }
  return body
}

// --- Checks before sending ---

// True for a whole number typed as text ("12", "-1"); not "" or "1.5"
const isWholeNumber = (text) => /^-?\d+$/.test(String(text).trim())

// Problems the form can spot itself — numbers left blank or not whole
// — in the server's {field, message} shape; the server checks the rest
export function localProblems(state) {
  const problems = []
  for (const field of NUMBER_FIELDS) {
    if (!isWholeNumber(state[field])) {
      problems.push({ field, message: "Enter a whole number" })
    }
  }
  for (const [list, fields] of Object.entries(NUMBER_ROW_FIELDS)) {
    state[list].forEach((row, index) => {
      for (const field of fields) {
        if (!isWholeNumber(row[field])) {
          problems.push({
            field: `${list}[${index}].${field}`,
            message: "Enter a whole number",
          })
        }
      }
    })
  }
  return problems
}

// The id of the input for an API field path: "actions[1].cost" ->
// "field-actions-1-cost", so a problem can link to its input
export const fieldId = (path) =>
  `field-${path.replace(/[^A-Za-z0-9]+/g, "-").replace(/-$/, "")}`

// --- Reducer ---

// Move list item at index by step (-1 up, 1 down), if it can move
function move(items, index, step) {
  const target = index + step
  if (index < 0 || target < 0 || target >= items.length) return items
  const next = [...items]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

// Every editor change, as a pure state transition
export function caseReducer(state, action) {
  switch (action.type) {
    case "reset":
      return action.state
    case "field":
      return { ...state, [action.name]: action.value }
    case "rowField":
      return {
        ...state,
        [action.list]: state[action.list].map((row) =>
          row.key === action.key
            ? { ...row, [action.name]: action.value }
            : row,
        ),
      }
    case "addRow":
      return {
        ...state,
        [action.list]: [
          ...state[action.list],
          { key: newKey(), ...BLANK_ROWS[action.list]() },
        ],
      }
    case "removeRow": {
      const next = {
        ...state,
        [action.list]: state[action.list].filter(
          (row) => row.key !== action.key,
        ),
      }
      // Symptoms revealed by a removed action become known from start
      if (action.list === "actions") {
        next.symptoms = state.symptoms.map((symptom) =>
          symptom.revealedBy === action.key
            ? { ...symptom, revealedBy: "" }
            : symptom,
        )
      }
      return next
    }
    case "moveRow": {
      const items = state[action.list]
      const index = items.findIndex((row) => row.key === action.key)
      return { ...state, [action.list]: move(items, index, action.step) }
    }
    default:
      throw new Error(`Unknown editor action ${action.type}`)
  }
}
