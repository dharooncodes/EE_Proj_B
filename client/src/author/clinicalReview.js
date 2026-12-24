// Author:      Wajid Ali Saleem Chaudhry
// Description: Clinical review wording (H6): review dates in words,
//              today's UTC date for the date picker, and the credit
//              line players see on the case brief.

// Review dates are calendar days in UTC, matching the API's clock
const DAY = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeZone: "UTC",
})

// "2026-11-03" as "3 Nov 2026" in the reader's locale
export const formatDay = (iso) => DAY.format(new Date(`${iso}T00:00:00Z`))

// Today's UTC date as YYYY-MM-DD (the latest valid review date)
export const todayIso = () => new Date().toISOString().slice(0, 10)

// Staff badge wording and tone per review state. outdated = the review
// doesn't cover the case's current content.
export const REVIEW_STATES = {
  missing: { label: "Not reviewed", tone: "muted" },
  outdated: { label: "Needs re-review", tone: "danger" },
  current: { label: "Reviewed", tone: "accent2" },
  overdue: { label: "Review overdue", tone: "danger" },
}

// True when a case's review has to be done again
export const needsReReview = (state) =>
  state === "outdated" || state === "overdue"

// "Written by <university> · Clinically reviewed by <name>,
// <credentials> on <date>", or a plain note when there is no review
export function creditLine(brief) {
  const written = `Written by ${brief.organizationName}`
  if (!brief.clinicalReviewedOn) {
    return `${written} · Not yet clinically reviewed`
  }
  return (
    `${written} · Clinically reviewed by ${brief.clinicalReviewerName}, ` +
    `${brief.clinicalReviewerCredentials} on ` +
    formatDay(brief.clinicalReviewedOn)
  )
}
