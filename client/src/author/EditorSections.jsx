// Author:      Wajid Ali Saleem Chaudhry
// Description: The case editor's sections — basics, patient & vitals,
//              history, timeline, investigations & consults, symptoms,
//              answer & rules. Rows are added, removed and moved with
//              buttons (no dragging), so it all works by keyboard.

import { useContext } from "react"
import { NoPhiReminder } from "../components/NoPhiReminder.jsx"
import { useCategories } from "../play/playApi.js"
import { useDisciplines } from "../lib/queries.js"
import { LOCKED_WHEN_PLAYED, fieldId } from "./caseDoc.js"
import { EditorContext } from "./editorShared.js"
import { CheckField, SelectField, TextField } from "./fields.jsx"

const SMALL_BUTTON =
  "rounded-lg border border-line-strong px-2 py-1 text-xs uppercase " +
  "tracking-widest text-muted hover:text-accent disabled:opacity-40"

// --- Shared pieces ---

// The editor's state, dispatch, problems and locks
const useEditor = () => useContext(EditorContext)

// True if a played case freezes this field (list "case" = own field)
function useLocked(list, field) {
  const { played } = useEditor()
  return Boolean(played && LOCKED_WHEN_PLAYED[list]?.includes(field))
}

// Setter for one of the case's own fields
function useCaseField(name) {
  const { state, dispatch } = useEditor()
  return {
    value: state[name],
    onChange: (value) => dispatch({ type: "field", name, value }),
    path: name,
    disabled: useLocked("case", name),
  }
}

// A titled section; a problem with the whole list shows under the
// heading, where the problem list's link lands
function EditorSection({ id, title, listPath, children }) {
  const { problems } = useEditor()
  const listProblem = listPath && problems.get(listPath)
  return (
    <section
      id={`section-${id}`}
      aria-labelledby={`section-${id}-heading`}
      className="space-y-4 rounded-2xl border border-line bg-panel p-6"
    >
      <h2
        id={`section-${id}-heading`}
        className="font-serif text-2xl font-bold"
      >
        {title}
      </h2>
      {listProblem && (
        <p id={fieldId(listPath)} tabIndex={-1} className="text-sm text-danger">
          {listProblem}
        </p>
      )}
      {children}
    </section>
  )
}

// Rows of one list, each in a fieldset with move/remove buttons, and
// an Add button. renderRow(row, index, field) draws one row's inputs;
// field(name) gives an input its value, setter, path and lock.
// orderable=false hides Up/Down for lists the server orders itself.
function RowList({ list, noun, renderRow, orderable = true }) {
  const { state, dispatch, readOnly, played, saving } = useEditor()
  const rows = state[list]

  // Props for row field `name`: value, setter, API path, lock
  const fieldFor = (row, index) => (name) => ({
    value: row[name],
    onChange: (value) =>
      dispatch({ type: "rowField", list, key: row.key, name, value }),
    path: `${list}[${index}].${name}`,
    // Only stored rows are frozen; a new row is free to set up
    disabled: Boolean(
      played && row.id && LOCKED_WHEN_PLAYED[list]?.includes(name),
    ),
  })

  return (
    <div className="space-y-4">
      {rows.map((row, index) => {
        const label = `${noun} ${index + 1}`
        return (
          <fieldset
            key={row.key}
            className="space-y-3 rounded-lg border border-line p-4"
          >
            <legend
              className="px-1 text-xs font-semibold uppercase
                tracking-wider text-muted"
            >
              {label}
            </legend>
            {renderRow(row, index, fieldFor(row, index))}
            {!readOnly && (
              <div className="flex flex-wrap gap-2">
                {orderable && (
                  <>
                    <button
                      type="button"
                      aria-label={`Move ${label} up`}
                      disabled={saving || index === 0}
                      onClick={() =>
                        dispatch({
                          type: "moveRow",
                          list,
                          key: row.key,
                          step: -1,
                        })
                      }
                      className={SMALL_BUTTON}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      aria-label={`Move ${label} down`}
                      disabled={saving || index === rows.length - 1}
                      onClick={() =>
                        dispatch({
                          type: "moveRow",
                          list,
                          key: row.key,
                          step: 1,
                        })
                      }
                      className={SMALL_BUTTON}
                    >
                      Down
                    </button>
                  </>
                )}
                {/* Played cases keep every row (past attempts use them) */}
                {!(played && row.id) && (
                  <button
                    type="button"
                    aria-label={`Remove ${label}`}
                    disabled={saving}
                    onClick={() =>
                      dispatch({ type: "removeRow", list, key: row.key })
                    }
                    className={`${SMALL_BUTTON} hover:text-danger`}
                  >
                    Remove
                  </button>
                )}
              </div>
            )}
          </fieldset>
        )
      })}
      {rows.length === 0 && (
        <p className="text-sm text-muted">No {noun.toLowerCase()}s yet.</p>
      )}
      {!readOnly && (
        <button
          type="button"
          disabled={saving}
          onClick={() => dispatch({ type: "addRow", list })}
          className="rounded border border-accent px-3 py-1.5 text-sm
            font-semibold uppercase tracking-wider text-accent
            hover:bg-accent hover:text-on-accent"
        >
          Add {noun.toLowerCase()}
        </button>
      )}
    </div>
  )
}

// --- Sections ---

// Title, summary, discipline, difficulty and who may play it
function Basics() {
  const disciplines = useDisciplines()
  const options = [
    ["", "Choose a discipline"],
    ...(disciplines.data ?? []).map((d) => [d.id, d.name]),
  ]
  return (
    <EditorSection id="basics" title="Basics">
      <TextField label="Title" maxLength={200} {...useCaseField("title")} />
      <TextField
        label="Summary"
        hint="What players read first. Don't give the answer away."
        multiline
        maxLength={5000}
        {...useCaseField("summary")}
      />
      <div className="grid gap-4 sm:grid-cols-3">
        <SelectField
          label="Discipline"
          options={options}
          {...useCaseField("disciplineId")}
        />
        <SelectField
          label="Difficulty"
          options={[
            ["easy", "Easy"],
            ["medium", "Medium"],
            ["hard", "Hard"],
          ]}
          {...useCaseField("difficulty")}
        />
        <SelectField
          label="Who can play it"
          hint={
            "Public cases need your university admin's approval, " +
            "then an internal admin publishes them."
          }
          options={[
            ["org", "Your organisation only"],
            ["public", "Everyone (public library)"],
          ]}
          {...useCaseField("visibility")}
        />
      </div>
    </EditorSection>
  )
}

// The patient and the vital signs shown from the start
function Patient() {
  return (
    <EditorSection id="patient" title="Patient & vitals" listPath="vitals">
      <NoPhiReminder />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Patient name"
          maxLength={200}
          {...useCaseField("patientName")}
        />
        <TextField
          label="Age"
          inputMode="numeric"
          {...useCaseField("patientAge")}
        />
        <TextField
          label="Sex"
          maxLength={200}
          {...useCaseField("patientSex")}
        />
        <TextField
          label="Occupation (optional)"
          maxLength={200}
          {...useCaseField("patientOccupation")}
        />
      </div>
      <h3 className="text-sm font-semibold uppercase tracking-wider text-muted">
        Vital signs
      </h3>
      <RowList
        list="vitals"
        noun="Vital sign"
        renderRow={(_row, _index, field) => (
          <div className="grid gap-3 sm:grid-cols-3">
            <TextField label="Label" maxLength={200} {...field("label")} />
            <TextField label="Value" maxLength={200} {...field("value")} />
            <TextField
              label="Unit (optional)"
              maxLength={200}
              {...field("unit")}
            />
          </div>
        )}
      />
    </EditorSection>
  )
}

// History sections the player reads from the start
function History() {
  return (
    <EditorSection id="history" title="History" listPath="history">
      <NoPhiReminder />
      <RowList
        list="history"
        noun="Section"
        renderRow={(_row, _index, field) => (
          <>
            <TextField
              label="Heading"
              hint="e.g. Presenting complaint, Medical history"
              maxLength={200}
              {...field("section")}
            />
            <TextField
              label="Text"
              multiline
              maxLength={5000}
              {...field("body")}
            />
          </>
        )}
      />
    </EditorSection>
  )
}

// The Patient Story feed, by day and time
function Timeline() {
  return (
    <EditorSection id="timeline" title="Timeline" listPath="timeline">
      <NoPhiReminder />
      <p className="text-sm text-muted">
        Players see these in day and time order; day 1 is admission.
      </p>
      <RowList
        list="timeline"
        noun="Event"
        orderable={false}
        renderRow={(_row, _index, field) => (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <SelectField
                label="Who"
                options={[
                  ["patient", "Patient"],
                  ["nurse", "Nurse"],
                  ["doctor", "Doctor"],
                ]}
                {...field("source")}
              />
              <TextField
                label="Day"
                inputMode="numeric"
                {...field("storyDay")}
              />
              <TextField
                label="Time (optional)"
                type="time"
                {...field("storyTime")}
              />
            </div>
            <TextField
              label="What happened"
              multiline
              maxLength={5000}
              {...field("body")}
            />
          </>
        )}
      />
    </EditorSection>
  )
}

// What a move buys: investigations (1-2 moves) and consults (free
// hints), each with the result the player unlocks
function Actions() {
  const { dispatch } = useEditor()
  return (
    <EditorSection
      id="actions"
      title="Investigations & consults"
      listPath="actions"
    >
      <p className="text-sm text-muted">
        Investigations cost 1 or 2 moves. Consults are the free hints: add one
        per hint allowed.
      </p>
      <RowList
        list="actions"
        noun="Action"
        renderRow={(row, _index, field) => {
          const kind = field("kind")
          // A consult is always free; an investigation starts at 1
          const changeKind = (value) => {
            kind.onChange(value)
            dispatch({
              type: "rowField",
              list: "actions",
              key: row.key,
              name: "cost",
              value: value === "consult" ? "0" : "1",
            })
          }
          return (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <SelectField
                  label="Kind"
                  options={[
                    ["investigation", "Investigation"],
                    ["consult", "Consult (free hint)"],
                  ]}
                  {...kind}
                  onChange={changeKind}
                />
                <TextField label="Label" maxLength={200} {...field("label")} />
                <SelectField
                  label="Cost in moves"
                  options={
                    row.kind === "consult"
                      ? [["0", "0 (free)"]]
                      : [
                          ["1", "1 move"],
                          ["2", "2 moves"],
                        ]
                  }
                  {...field("cost")}
                />
              </div>
              <TextField
                label="Result title"
                maxLength={200}
                {...field("resultTitle")}
              />
              <TextField
                label="Result"
                multiline
                maxLength={5000}
                {...field("resultBody")}
              />
              <TextField
                label="Medical detail (optional)"
                hint="Shown behind a 'more detail' toggle."
                multiline
                maxLength={5000}
                {...field("resultMedicalDetail")}
              />
            </>
          )
        }}
      />
    </EditorSection>
  )
}

// Symptoms, known from the start or unlocked by an investigation
function Symptoms() {
  const { state } = useEditor()
  const revealOptions = [
    ["", "Known from the start"],
    ...state.actions.map((action, index) => [
      action.key,
      action.label.trim() || `Action ${index + 1} (no label yet)`,
    ]),
  ]
  return (
    <EditorSection id="symptoms" title="Symptoms" listPath="symptoms">
      <p className="text-sm text-muted">
        Players see symptoms known from the start first, then each one as its
        investigation is done.
      </p>
      <RowList
        list="symptoms"
        noun="Symptom"
        orderable={false}
        renderRow={(_row, _index, field) => (
          <div className="grid items-end gap-3 sm:grid-cols-3">
            <TextField label="Name" maxLength={200} {...field("name")} />
            <SelectField
              label="Revealed by"
              options={revealOptions}
              {...field("revealedBy")}
            />
            <CheckField
              label="Key symptom"
              {...field("isKeySymptom")}
              checked={field("isKeySymptom").value === true}
            />
          </div>
        )}
      />
    </EditorSection>
  )
}

// The hidden answer and the game's limits
function Answer() {
  const categories = useCategories()
  const options = [
    ["", "Choose the correct answer"],
    ...(categories.data ?? []).map((c) => [c.id, c.name]),
  ]
  return (
    <EditorSection id="answer" title="Answer & rules">
      <SelectField
        label="Correct answer"
        hint="Never shown to players until they solve or give up."
        options={options}
        {...useCaseField("correctCategoryId")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Starting moves"
          inputMode="numeric"
          {...useCaseField("startingMoves")}
        />
        <SelectField
          label="Free hints"
          options={[
            ["1", "1 hint"],
            ["2", "2 hints"],
          ]}
          {...useCaseField("hintLimit")}
        />
      </div>
    </EditorSection>
  )
}

const SECTION_VIEWS = {
  basics: Basics,
  patient: Patient,
  history: History,
  timeline: Timeline,
  actions: Actions,
  symptoms: Symptoms,
  answer: Answer,
}

// The one section being edited (ids as in SECTIONS)
export function EditorSections({ current }) {
  const View = SECTION_VIEWS[current]
  return <View />
}
