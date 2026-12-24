// Author:      Wajid Ali Saleem Chaudhry
// Description: A case's clinical review state (H6) as a chip, for the
//              case list, editor, preview and review queue.

import { Chip } from "../components/Chip.jsx"
import { REVIEW_STATES } from "./clinicalReview.js"

// <ReviewStateChip state="overdue" />; labelled = say what the chip is
// about, where no heading does
export function ReviewStateChip({ state, labelled = false }) {
  const { label, tone } = REVIEW_STATES[state]
  const chip = <Chip tone={tone}>{label}</Chip>
  if (!labelled) return chip
  return (
    <span className="flex items-center gap-2 text-xs text-muted">
      Clinical review: {chip}
    </span>
  )
}
