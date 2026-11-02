// Author:      Wajid Ali Saleem Chaudhry
// Description: Your university's members and join code.
//              Staff only; loaded on demand.

import { PageHeader } from "../components/PageHeader.jsx"

// Page frame; TODO: the portal arrives in step 8
export function OrgPortal() {
  return (
    <section className="mx-auto w-full max-w-6xl p-6">
      <PageHeader
        title="Partner"
        accent="Portal"
        subtitle="Your university's members and join code"
      />
    </section>
  )
}
