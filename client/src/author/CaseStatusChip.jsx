// Author:      Wajid Ali Saleem Chaudhry
// Description: A case's review status as a chip, in one wording
//              across the author list, editor and review queue.

import { Chip } from "../components/Chip.jsx"
import { STATUS_LABELS } from "./editorShared.js"

const STATUS_TONES = {
  draft: "muted",
  in_review: "accent-2",
  published: "accent",
}

// <CaseStatusChip status="in_review" />
export function CaseStatusChip({ status }) {
  return <Chip tone={STATUS_TONES[status]}>{STATUS_LABELS[status]}</Chip>
}
