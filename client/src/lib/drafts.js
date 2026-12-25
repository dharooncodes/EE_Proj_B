// Author:      Wajid Ali Saleem Chaudhry
// Description: Unsaved case edits and other unsent text, kept to survive
//              signing in again. Held in this tab's memory only (never
//              in browser storage) and filed under the user who typed them.

// user id -> Map of key -> draft. The key is a case id ("new" for an
// unsaved case) or, for other forms, "note:...", "report:..."
// and so on (auth/useKept.js).
const drafts = new Map()

// The user's draft under this key, else null
export const readDraft = (userId, key) => drafts.get(userId)?.get(key) ?? null

// Keep (or replace) the user's draft under this key
export function keepDraft(userId, key, draft) {
  if (!drafts.has(userId)) drafts.set(userId, new Map())
  drafts.get(userId).set(key, draft)
}

// Forget one draft: it was saved or given up
export function dropDraft(userId, key) {
  const own = drafts.get(userId)
  own?.delete(key)
  if (own?.size === 0) drafts.delete(userId)
}

// Forget everyone's drafts but this user's (no id: everyone's)
export function dropOtherDrafts(userId) {
  for (const id of drafts.keys()) if (id !== userId) drafts.delete(id)
}

// Whether any draft is waiting for its author to sign in again
export const hasDrafts = () => drafts.size > 0
