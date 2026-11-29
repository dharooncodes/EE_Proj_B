// Author:      Wajid Ali Saleem Chaudhry
// Description: A case's clinical review state (H6) as a chip, for the
//              case list and the editor's review panel.

import { Chip } from "../components/Chip.jsx"
import { REVIEW_STATES } from "./clinicalReview.js"

// <ReviewStateChip state="overdue" />
export function ReviewStateChip({ state }) {
  const { label, tone } = REVIEW_STATES[state]
  return <Chip tone={tone}>{label}</Chip>
}
