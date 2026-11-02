// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the case editor's form state — conversion to
//              and from the API, local checks and the reducer.

import { describe, expect, it } from "vitest"
import {
  caseReducer,
  emptyDocument,
  fieldId,
  fromServer,
  localProblems,
  toSaveBody,
} from "./caseDoc.js"

// A stored case as GET /author/cases/:id returns it (trimmed)
const SERVER_DOC = {
  title: "The cough",
  summary: "Summary",
  disciplineId: "d1",
  difficulty: "medium",
  visibility: "org",
  startingMoves: 10,
  hintLimit: 1,
  correctCategoryId: null,
  patientName: "George",
  patientAge: 67,
  patientSex: "Male",
  patientOccupation: null,
  history: [{ id: "h1", section: "Complaint", body: "Cough" }],
  vitals: [{ id: "v1", label: "HR", value: "52", unit: null }],
  timeline: [
    { id: "t1", source: "nurse", storyDay: 1, storyTime: null, body: "In" },
  ],
  actions: [
    {
      id: "a1",
      kind: "investigation",
      label: "ECG",
      cost: 2,
      resultTitle: "ECG",
      resultBody: "Slow",
      resultMedicalDetail: null,
    },
  ],
  symptoms: [
    { id: "s1", name: "Bradycardia", isKeySymptom: true, revealedBy: "a1" },
  ],
}

// Apply actions to state in order
const run = (state, ...actions) => actions.reduce(caseReducer, state)

describe("fromServer / toSaveBody", () => {
  // Stored rows round-trip by id, with nulls and numbers restored
  it("round-trips a stored document", () => {
    const state = fromServer(SERVER_DOC)
    expect(state.startingMoves).toBe("10")
    expect(state.correctCategoryId).toBe("")
    expect(state.actions[0]).toMatchObject({ key: "a1", id: "a1", cost: "2" })
    const { history, vitals, timeline, actions, symptoms, ...fields } =
      SERVER_DOC
    expect(toSaveBody(state)).toEqual({
      ...fields,
      history,
      vitals: [{ ...vitals[0], unit: "" }],
      timeline,
      actions: [{ ...actions[0], resultMedicalDetail: "" }],
      symptoms,
    })
  })

  // New rows go by key; a symptom can point at a new action's key
  it("sends new rows by key", () => {
    const state = run(
      emptyDocument(),
      { type: "addRow", list: "actions" },
      { type: "addRow", list: "symptoms" },
    )
    const actionKey = state.actions[0].key
    const linked = run(state, {
      type: "rowField",
      list: "symptoms",
      key: state.symptoms[0].key,
      name: "revealedBy",
      value: actionKey,
    })
    const body = toSaveBody(linked)
    expect(body.actions[0]).toMatchObject({ key: actionKey, cost: 1 })
    expect(body.actions[0].id).toBeUndefined()
    expect(body.symptoms[0].revealedBy).toBe(actionKey)
    expect(actionKey).toMatch(/^[A-Za-z0-9_-]{1,40}$/)
  })
})

// Blank optional values go to the server as null, not ""
it("sends blank optional values as null", () => {
  const state = run(
    emptyDocument(),
    { type: "addRow", list: "symptoms" },
    { type: "addRow", list: "timeline" },
  )
  const body = toSaveBody(state)
  expect(body.symptoms[0].revealedBy).toBeNull()
  expect(body.timeline[0].storyTime).toBeNull()
  expect(body.patientOccupation).toBeNull()
})

describe("localProblems", () => {
  // Blank or fractional numbers are caught before sending
  it("flags numbers that aren't whole", () => {
    const state = run(
      { ...emptyDocument(), hintLimit: "1.5" },
      { type: "addRow", list: "actions" },
    )
    const key = state.actions[0].key
    const bad = run(state, {
      type: "rowField",
      list: "actions",
      key,
      name: "cost",
      value: "",
    })
    expect(localProblems(bad).map((p) => p.field)).toEqual([
      "hintLimit",
      "patientAge",
      "actions[0].cost",
    ])
    expect(localProblems({ ...fromServer(SERVER_DOC) })).toEqual([])
  })
})

describe("caseReducer", () => {
  // Fields and row fields change without touching anything else
  it("edits fields", () => {
    const state = fromServer(SERVER_DOC)
    const next = run(
      state,
      { type: "field", name: "title", value: "New" },
      {
        type: "rowField",
        list: "history",
        key: "h1",
        name: "body",
        value: "Worse",
      },
    )
    expect(next.title).toBe("New")
    expect(next.history[0].body).toBe("Worse")
    expect(state.title).toBe("The cough")
  })

  // Rows move up and down, but not past either end
  it("moves rows", () => {
    const state = run(fromServer(SERVER_DOC), {
      type: "addRow",
      list: "history",
    })
    const added = state.history[1].key
    const up = run(state, {
      type: "moveRow",
      list: "history",
      key: added,
      step: -1,
    })
    expect(up.history.map((r) => r.key)).toEqual([added, "h1"])
    const stuck = run(up, {
      type: "moveRow",
      list: "history",
      key: added,
      step: -1,
    })
    expect(stuck.history).toBe(up.history)
  })

  // Removing an action unlinks the symptoms it revealed
  it("unlinks symptoms when their action goes", () => {
    const next = run(fromServer(SERVER_DOC), {
      type: "removeRow",
      list: "actions",
      key: "a1",
    })
    expect(next.actions).toEqual([])
    expect(next.symptoms[0].revealedBy).toBe("")
  })

  // A reset replaces the whole state (after a save or reload)
  it("resets", () => {
    const fresh = emptyDocument()
    expect(run(fromServer(SERVER_DOC), { type: "reset", state: fresh })).toBe(
      fresh,
    )
  })

  it("refuses unknown actions", () => {
    expect(() => caseReducer(emptyDocument(), { type: "nope" })).toThrow()
  })
})

describe("fieldId", () => {
  // Problem paths map to input ids
  it.each([
    ["title", "field-title"],
    ["actions[1].cost", "field-actions-1-cost"],
    ["symptoms", "field-symptoms"],
  ])("%s -> %s", (path, id) => {
    expect(fieldId(path)).toBe(id)
  })
})
