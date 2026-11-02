// Author:      Wajid Ali Saleem Chaudhry
// Description: Server data for the play view. Every game action's
//              response (the new session) replaces the cached session:
//              moves and points only ever change as the server says.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ApiError, api } from "../lib/api.js"
import { keys } from "../lib/queries.js"

// --- Reads ---

// The attempt: progress, unlocked results, notes, outcome
export const useSession = (id) =>
  useQuery({
    queryKey: keys.session(id),
    queryFn: () => api(`/sessions/${id}`),
  })

// The case briefing (static for an attempt, so never refetched)
export const useCaseDetail = (caseId) =>
  useQuery({
    queryKey: keys.caseDetail(caseId),
    queryFn: () => api(`/cases/${caseId}`),
    enabled: Boolean(caseId),
    staleTime: Infinity,
  })

// The answer options
export const useCategories = () =>
  useQuery({
    queryKey: keys.categories,
    queryFn: () => api("/hypothesis-categories"),
    staleTime: Infinity,
  })

// --- Errors ---

// What to tell the player when a game action fails. The API's own
// messages for refused moves ("Not enough moves left") are written
// for players; anything else gets a generic line.
export function gameErrorMessage(error) {
  if (error instanceof ApiError && [400, 404, 409].includes(error.status)) {
    return error.message
  }
  return "Something went wrong. Please try again."
}

// --- Writes ---

// A game action on session id. toSession picks the new session out of
// the response; endsAttempt also refreshes score, streak and history.
// A refusal refetches the session, since the server's view differs
// from ours (e.g. finished in another tab).
function useGameAction(id, request, options = {}) {
  const { toSession = (body) => body, endsAttempt = false } = options
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onSuccess: (body) => {
      queryClient.setQueryData(keys.session(id), toSession(body))
      if (endsAttempt) {
        queryClient.invalidateQueries({ queryKey: keys.stats })
        queryClient.invalidateQueries({ queryKey: keys.sessions })
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status < 500) {
        queryClient.invalidateQueries({ queryKey: keys.session(id) })
      }
    },
  })
}

// Spend an investigation or a free hint
export const useTakeAction = (id) =>
  useGameAction(id, (actionId) =>
    api(`/sessions/${id}/actions`, { method: "POST", body: { actionId } }),
  )

// Submit { hypothesisCategoryId, confidence }; ends the attempt
export const useSubmit = (id) =>
  useGameAction(
    id,
    (answer) =>
      api(`/sessions/${id}/submission`, { method: "POST", body: answer }),
    { toSession: (body) => body.session, endsAttempt: true },
  )

// Give up and see the answer
export const useReveal = (id) =>
  useGameAction(id, () => api(`/sessions/${id}/reveal`, { method: "POST" }), {
    endsAttempt: true,
  })

// --- Notes (optimistic: low stakes, rolled back on failure) ---

// Apply change(notes) to the cached session's notes
function editNotes(queryClient, id, change) {
  queryClient.setQueryData(keys.session(id), (session) =>
    session ? { ...session, notes: change(session.notes) } : session,
  )
}

// One note mutation: optimistic(notes, vars) shows it at once;
// settled(notes, vars, note) swaps in the server's answer. A failure
// puts back only the notes, never the whole session, so a move made
// while the note was in flight is not undone.
function useNoteMutation(id, request, optimistic, settled) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: request,
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: keys.session(id) })
      const before = queryClient.getQueryData(keys.session(id))?.notes
      editNotes(queryClient, id, (notes) => optimistic(notes, vars))
      return { before }
    },
    onError: (_error, _vars, context) => {
      if (context?.before) editNotes(queryClient, id, () => context.before)
    },
    onSuccess: (note, vars) => {
      editNotes(queryClient, id, (notes) => settled(notes, vars, note))
    },
  })
}

// Temporary id for a note the server has not saved yet
const pendingId = (body) => `pending-${body.length}-${Date.now()}`

// Add a note: body
export const useAddNote = (id) =>
  useNoteMutation(
    id,
    (body) => api(`/sessions/${id}/notes`, { method: "POST", body: { body } }),
    (notes, body) => [
      ...notes,
      { id: pendingId(body), body, createdAt: new Date().toISOString() },
    ],
    (notes, _body, saved) => [
      ...notes.filter((n) => !String(n.id).startsWith("pending-")),
      saved,
    ],
  )

// Edit a note: { noteId, body }
export const useEditNote = (id) =>
  useNoteMutation(
    id,
    ({ noteId, body }) =>
      api(`/sessions/${id}/notes/${noteId}`, {
        method: "PUT",
        body: { body },
      }),
    (notes, { noteId, body }) =>
      notes.map((n) => (n.id === noteId ? { ...n, body } : n)),
    (notes, { noteId }, saved) =>
      notes.map((n) => (n.id === noteId ? saved : n)),
  )

// Delete a note: noteId
export const useDeleteNote = (id) =>
  useNoteMutation(
    id,
    (noteId) => api(`/sessions/${id}/notes/${noteId}`, { method: "DELETE" }),
    (notes, noteId) => notes.filter((n) => n.id !== noteId),
    (notes) => notes,
  )
