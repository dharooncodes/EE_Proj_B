// Author:      Wajid Ali Saleem Chaudhry
// Description: Organisations, users and platform counts.
//              Staff only; loaded on demand.

import { PageHeader } from "../components/PageHeader.jsx"

// Page frame; TODO: the command centre arrives in step 8
export function AdminCentre() {
  return (
    <section className="mx-auto w-full max-w-6xl p-6">
      <PageHeader
        title="Command"
        accent="Centre"
        subtitle="Organisations, users and platform counts"
      />
    </section>
  )
}
