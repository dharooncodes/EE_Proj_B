// Author:      Wajid Ali Saleem Chaudhry
// Description: Cases waiting for approval.
//              Staff only; loaded on demand.

import { PageHeader } from "../components/PageHeader.jsx"

// Page frame; TODO: the review queue arrives in step 7
export function ReviewQueue() {
  return (
    <section className="mx-auto w-full max-w-6xl p-6">
      <PageHeader
        title="Review"
        accent="Queue"
        subtitle="Cases waiting for approval"
      />
    </section>
  )
}
