// Author:      Wajid Ali Saleem Chaudhry
// Description: Unsaved case edits, kept so they survive signing in
//              again. Held in this tab's memory only (never in browser
//              storage) and filed under the user who typed them.

// user id -> Map of case id ("new" for an unsaved case) -> draft
const drafts = new Map()

// The user's draft of a case, else null
export const readDraft = (userId, caseId) =>
  drafts.get(userId)?.get(caseId) ?? null

// Keep (or replace) the user's draft of a case
export function keepDraft(userId, caseId, draft) {
  if (!drafts.has(userId)) drafts.set(userId, new Map())
  drafts.get(userId).set(caseId, draft)
}

// Forget one draft: it was saved or given up
export function dropDraft(userId, caseId) {
  const own = drafts.get(userId)
  own?.delete(caseId)
  if (own?.size === 0) drafts.delete(userId)
}

// Forget everyone's drafts but this user's (no id: everyone's)
export function dropOtherDrafts(userId) {
  for (const id of drafts.keys()) if (id !== userId) drafts.delete(id)
}

// Whether any draft is waiting for its author to sign in again
export const hasDrafts = () => drafts.size > 0
