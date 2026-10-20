// Author:      Wajid Ali Saleem Chaudhry
// Description: Unit tests for the case lifecycle draft -> in_review ->
//              published, who may move a case, and its audit row (S12).

import { describe, expect, it } from "vitest"

import { transitionCaseStatus } from "../../src/domain/caseStatus.js"
import { expectDomainError } from "./expectDomainError.js"

const NOW = new Date("2026-10-19T12:00:00Z")
const UNI = "org-uni"

// A university-owned case; visibility "org" unless overridden
const caseRow = (status, overrides = {}) => ({
  id: "case-1",
  organizationId: UNI,
  status,
  visibility: "org",
  correctCategoryId: "cat-adr",
  ...overrides,
})

const actor = (role, organizationId = UNI) => ({
  id: `user-${role}`,
  role,
  organizationId,
})

const admin = actor("admin", "org-internal")
const orgAdmin = actor("org_admin")
const author = actor("author")
const player = actor("player")

// --- Allowed moves ---

describe("transitionCaseStatus — allowed", () => {
  it.each([
    ["draft", "in_review", author],
    ["draft", "in_review", orgAdmin],
    ["in_review", "draft", orgAdmin],
    ["in_review", "published", orgAdmin],
    ["published", "draft", orgAdmin],
  ])("%s -> %s by the case's own %o", (from, to, who) => {
    expect(transitionCaseStatus(caseRow(from), to, who, NOW).status).toBe(to)
  })

  it.each([
    ["draft", "in_review"],
    ["in_review", "draft"],
    ["in_review", "published"],
    ["published", "draft"],
  ])("%s -> %s by an internal admin of another org", (from, to) => {
    expect(transitionCaseStatus(caseRow(from), to, admin, NOW).status).toBe(to)
  })

  it("lets an internal admin publish to the public library", () => {
    const row = caseRow("in_review", { visibility: "public" })

    expect(transitionCaseStatus(row, "published", admin, NOW).status).toBe(
      "published",
    )
  })

  it("returns the audit row for who changed it and when", () => {
    const { change } = transitionCaseStatus(
      caseRow("draft"),
      "in_review",
      author,
      NOW,
    )

    expect(change).toEqual({
      caseId: "case-1",
      fromStatus: "draft",
      toStatus: "in_review",
      changedBy: "user-author",
      changedAt: NOW,
    })
  })
})

// --- Refused moves ---

describe("transitionCaseStatus — refused", () => {
  it.each([
    ["draft", "published"],
    ["published", "in_review"],
    ["draft", "draft"],
    ["published", "published"],
    ["draft", "archived"],
  ])("never allows %s -> %s, even for an admin", (from, to) => {
    expectDomainError(
      () => transitionCaseStatus(caseRow(from), to, admin, NOW),
      "INVALID_TRANSITION",
    )
  })

  it.each([
    ["in_review", "draft"],
    ["in_review", "published"],
    ["published", "draft"],
  ])("does not let an author move %s -> %s", (from, to) => {
    expectDomainError(
      () => transitionCaseStatus(caseRow(from), to, author, NOW),
      "FORBIDDEN",
    )
  })

  it("does not let a player change any status", () => {
    expectDomainError(
      () => transitionCaseStatus(caseRow("draft"), "in_review", player, NOW),
      "FORBIDDEN",
    )
  })

  it.each([orgAdmin, author])("keeps %o out of another org's cases", (who) => {
    const other = caseRow("draft", { organizationId: "org-other" })

    expectDomainError(
      () => transitionCaseStatus(other, "in_review", who, NOW),
      "FORBIDDEN",
    )
  })

  it("leaves publishing to the public library to internal admins", () => {
    const row = caseRow("in_review", { visibility: "public" })

    expectDomainError(
      () => transitionCaseStatus(row, "published", orgAdmin, NOW),
      "PUBLIC_NEEDS_ADMIN",
    )
  })

  it("will not publish a case with no correct answer", () => {
    const row = caseRow("in_review", { correctCategoryId: null })

    expectDomainError(
      () => transitionCaseStatus(row, "published", admin, NOW),
      "MISSING_ANSWER",
    )
  })
})
