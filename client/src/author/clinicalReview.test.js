// Author:      Wajid Ali Saleem Chaudhry
// Description: Unit tests for the clinical review wording (H6): the
//              players' credit line and UTC day formatting.

import { describe, expect, it } from "vitest"
import { creditLine, formatDay, todayIso } from "./clinicalReview.js"

const BRIEF = {
  organizationName: "Northfield University",
  clinicalReviewerName: "Dr Ada Reviewer",
  clinicalReviewerCredentials: "MBBS, MRCP",
  clinicalReviewedOn: "2026-11-03",
}

describe("creditLine", () => {
  // University, reviewer, credentials and date; never the author
  it("credits the university and the reviewer", () => {
    expect(creditLine(BRIEF)).toBe(
      "Written by Northfield University · Clinically reviewed by " +
        `Dr Ada Reviewer, MBBS, MRCP on ${formatDay("2026-11-03")}`,
    )
  })

  // Cases published before H6 say so honestly (decision 28)
  it("says when there is no review", () => {
    expect(creditLine({ ...BRIEF, clinicalReviewedOn: null })).toBe(
      "Written by Northfield University · Not yet clinically reviewed",
    )
  })
})

describe("dates", () => {
  // A calendar day never shifts with the reader's time zone
  it("formats the stored day itself", () => {
    expect(formatDay("2026-01-01")).toMatch(/2026/)
    expect(formatDay("2026-01-01")).not.toMatch(/2025/)
  })

  // Today is a YYYY-MM-DD string
  it("gives today as an ISO day", () => {
    expect(todayIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
