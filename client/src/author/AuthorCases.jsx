// Author:      Wajid Ali Saleem Chaudhry
// Description: Cases you write for your organisation.
//              Staff only; loaded on demand.

import { PageHeader } from "../components/PageHeader.jsx"

// Page frame; TODO: the case list and editor arrive in step 6
export function AuthorCases() {
  return (
    <section className="mx-auto w-full max-w-6xl p-6">
      <PageHeader
        title="Your"
        accent="Cases"
        subtitle="Cases you write for your organisation"
      />
    </section>
  )
}
