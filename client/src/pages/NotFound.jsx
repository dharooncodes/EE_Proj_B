// Author:      Wajid Ali Saleem Chaudhry
// Description: 404 page — also used for cases and sessions the player
//              may not see, which look the same as missing ones (S7).

import { Link } from "react-router"

// "Not found" message with a way back
export function NotFound({ what = "page" }) {
  return (
    <section className="m-auto max-w-md p-6 text-center">
      <h1 className="mb-2 font-serif text-3xl uppercase tracking-wide">
        Not found
      </h1>
      <p className="mb-6 text-muted">
        This {what} doesn&apos;t exist or isn&apos;t available to you.
      </p>
      <Link
        to="/"
        className="font-semibold uppercase tracking-wider text-accent
          hover:underline"
      >
        Back to start
      </Link>
    </section>
  )
}
