// Author:      Wajid Ali Saleem Chaudhry
// Description: Case lifecycle draft -> in_review -> published (S12).
//              Decides whether a status change is allowed and returns
//              the audit row recording who made it and when.

import { DomainError } from "./errors.js"

// Every allowed change and which org-scoped roles may make it. Internal
// admins may make any of these on any org's case; nothing else exists.
const TRANSITIONS = Object.freeze({
  "draft>in_review": ["author", "org_admin"], // submit for review
  "in_review>draft": ["org_admin"], // reject
  "in_review>published": ["org_admin"], // approve
  "published>draft": ["org_admin"], // unpublish to edit
})

// Throw unless this actor may move this case along this transition
function assertAllowed(caseRow, key, actor) {
  if (actor.role === "admin") return
  if (actor.organizationId !== caseRow.organizationId) {
    throw new DomainError("FORBIDDEN", "Case belongs to another org")
  }
  if (!TRANSITIONS[key].includes(actor.role)) {
    throw new DomainError("FORBIDDEN", "Role may not make this change")
  }
  // A university may approve its own cases, not the shared library's
  if (key === "in_review>published" && caseRow.visibility === "public") {
    throw new DomainError(
      "PUBLIC_NEEDS_ADMIN",
      "Only an internal admin can publish to the public library",
    )
  }
}

// New status plus audit row, or a DomainError if the change is refused
export function transitionCaseStatus(caseRow, next, actor, now) {
  const key = `${caseRow.status}>${next}`
  if (!Object.hasOwn(TRANSITIONS, key)) {
    throw new DomainError("INVALID_TRANSITION", `Cannot go ${key}`)
  }
  assertAllowed(caseRow, key, actor)
  if (next === "published" && !caseRow.correctCategoryId) {
    throw new DomainError("MISSING_ANSWER", "Set the correct answer first")
  }
  return {
    status: next,
    change: {
      caseId: caseRow.id,
      fromStatus: caseRow.status,
      toStatus: next,
      changedBy: actor.id,
      changedAt: now,
    },
  }
}
