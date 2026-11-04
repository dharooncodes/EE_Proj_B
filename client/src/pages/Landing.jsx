// Author:      Wajid Ali Saleem Chaudhry
// Description: Landing page from index.html — the logo and title over
//              the scrolling heartbeat. Sign-in lives in the header.

import { useAuth } from "../auth/auth.js"

// Why the last session ended -> what the landing page says
const ENDED_MESSAGES = {
  expired: "Your session expired. Please sign in again.",
  deleted: "This account has been deleted.",
}

// Title over the ECG trace
export function Landing() {
  const { session, ended } = useAuth()

  return (
    <section
      className="relative flex flex-1 flex-col items-center justify-center
        overflow-hidden px-6 text-center"
    >
      <div
        aria-hidden="true"
        className="ecg-line absolute inset-x-0 top-1/2 -z-10
          -translate-y-1/2"
      />
      {ended && !session && (
        <p role="status" className="mb-6 text-sm text-accent-2">
          {ENDED_MESSAGES[ended]}
        </p>
      )}
      <h1
        className="flex flex-wrap items-center justify-center gap-4
          font-serif text-4xl uppercase tracking-wide sm:text-5xl
          lg:text-6xl"
      >
        <span
          aria-hidden="true"
          className="flex h-[1.1em] w-[1.1em] items-center justify-center
            rounded-full border-2 border-accent font-sans text-[0.6em]
            font-bold text-accent"
        >
          +
        </span>
        <span>
          Diagnosis{" "}
          <span className="neon-text font-sans font-bold">Unknown</span>
        </span>
      </h1>
      <p className="mt-4 text-sm uppercase tracking-[0.35em] text-muted">
        Clinical reasoning game
      </p>
    </section>
  )
}
