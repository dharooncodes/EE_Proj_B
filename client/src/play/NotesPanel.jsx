// Author:      Wajid Ali Saleem Chaudhry
// Description: Hypothesis tab — the player's own notes for this
//              attempt: add, edit and delete. Unsaved text survives
//              signing in again.

import { useId } from "react"
import { useKept } from "../auth/useKept.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { NO_PHI_NOTES, NoPhiReminder } from "../components/NoPhiReminder.jsx"
import { useAddNote, useDeleteNote, useEditNote } from "./playApi.js"

const MAX_NOTE = 5000 // matches the API's limit

const FIELD = `${FIELD_CLASS} text-sm`
const SMALL_BUTTON =
  "inline-flex min-h-6 items-center text-xs uppercase tracking-widest " +
  "text-muted hover:text-accent disabled:opacity-50"

// One note, viewable or in edit mode
function NoteItem({ note, sessionId }) {
  const edit = useEditNote(sessionId)
  const remove = useDeleteNote(sessionId)
  // { base: the saved text it started from, text }; null = not editing
  const [draft, setDraft] = useKept(`note:${note.id}`, null)
  const pending = String(note.id).startsWith("pending-")
  const label = useId()

  // Save the edit; on failure keep the draft open to try again
  const save = () => {
    const body = draft.text.trim()
    if (!body) return
    // The promise settles even if the page has closed; mutate's own
    // callbacks don't, which would keep text that was saved
    edit.mutateAsync({ noteId: note.id, body }).then(
      () => setDraft(null),
      () => {}, // edit.isError shows it
    )
  }

  if (draft !== null) {
    // A kept edit can be older than the note, which may have been
    // changed on another device. While saving, the note shows our text.
    const changed = draft.base !== note.body && draft.text.trim() !== note.body
    return (
      <li className="space-y-2">
        <label htmlFor={label} className="sr-only">
          Edit note
        </label>
        <NoPhiReminder id={`${label}-hint`} text={NO_PHI_NOTES} />
        <textarea
          id={label}
          aria-describedby={`${label}-hint`}
          value={draft.text}
          maxLength={MAX_NOTE}
          onChange={(event) => {
            const text = event.target.value
            setDraft({ ...draft, text }, text !== draft.base)
          }}
          rows={3}
          className={FIELD}
        />
        {changed && (
          <p role="alert" className="text-xs text-danger">
            This note was changed since you started. Saving replaces that
            version; cancel to see it.
          </p>
        )}
        {edit.isError && (
          <p role="alert" className="text-xs text-danger">
            Could not save the change. Please try again.
          </p>
        )}
        <div className="flex gap-4">
          <button type="button" onClick={save} className={SMALL_BUTTON}>
            Save
          </button>
          <button
            type="button"
            onClick={() => setDraft(null)}
            className={SMALL_BUTTON}
          >
            Cancel
          </button>
        </div>
      </li>
    )
  }

  return (
    <li className="rounded border border-line bg-field p-3">
      <p className="whitespace-pre-wrap text-sm">{note.body}</p>
      {remove.isError && (
        <p role="alert" className="mt-1 text-xs text-danger">
          Could not delete this note. Please try again.
        </p>
      )}
      <div className="mt-2 flex gap-4">
        <button
          type="button"
          disabled={pending}
          onClick={() => setDraft({ base: note.body, text: note.body }, false)}
          className={SMALL_BUTTON}
        >
          Edit
        </button>
        <button
          type="button"
          disabled={pending || remove.isPending}
          onClick={() => remove.mutate(note.id)}
          className={SMALL_BUTTON}
        >
          Delete
        </button>
      </div>
    </li>
  )
}

// The note list and a box to add one
export function NotesPanel({ session }) {
  const add = useAddNote(session.id)
  const [text, setText] = useKept(`note:new:${session.id}`, "")
  const label = useId()

  // Add the note; the box keeps the text if saving fails
  const submit = (event) => {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    add.mutateAsync(body).then(
      () => setText(""),
      () => {}, // add.isError shows it
    )
  }

  return (
    <div className="space-y-4">
      {session.notes.length === 0 ? (
        <p className="text-sm text-muted">
          No notes yet. Jot down what you suspect and why.
        </p>
      ) : (
        <ul className="space-y-3">
          {session.notes.map((note) => (
            <NoteItem key={note.id} note={note} sessionId={session.id} />
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="space-y-2">
        <label htmlFor={label} className="block text-sm text-muted">
          New note
        </label>
        <NoPhiReminder id={`${label}-hint`} text={NO_PHI_NOTES} />
        <textarea
          id={label}
          aria-describedby={`${label}-hint`}
          value={text}
          maxLength={MAX_NOTE}
          onChange={(event) => setText(event.target.value)}
          rows={3}
          className={FIELD}
        />
        {add.isError && (
          <p role="alert" className="text-xs text-danger">
            {add.error?.code === "NOTE_LIMIT"
              ? add.error.message
              : "Could not save your note. It's still here — try again."}
          </p>
        )}
        <button
          type="submit"
          disabled={!text.trim() || add.isPending}
          className="rounded border border-accent px-4 py-1 text-sm
            uppercase tracking-wider text-accent hover:bg-accent
            hover:text-on-accent disabled:opacity-50"
        >
          Add note
        </button>
      </form>
    </div>
  )
}
