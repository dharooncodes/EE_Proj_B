// Author:      Wajid Ali Saleem Chaudhry
// Description: Landing page hero from index.html, with the way in:
//              sign in / register, or straight to the cases.

import { Link } from "react-router"
import { useAuth } from "../auth/auth.js"

const CTA =
  "rounded border px-6 py-2 text-sm font-semibold uppercase " +
  "tracking-wider transition"

// Title, tagline, the scrolling ECG trace and the call to action
export function Landing() {
  const { session, expired } = useAuth()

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
      {expired && !session && (
        <p role="status" className="mb-6 text-sm text-accent-2">
          Your session expired. Please sign in again.
        </p>
      )}
      <h1 className="mb-4 font-serif text-5xl uppercase tracking-wide">
        Diagnosis <span className="neon-text font-sans font-bold">Unknown</span>
      </h1>
      <p className="mb-8 max-w-xl text-sm uppercase tracking-widest text-muted">
        A clinical reasoning game for medical trainees
      </p>
      {session ? (
        <Link
          to="/disciplines"
          className={`${CTA} border-accent text-accent hover:bg-accent
            hover:text-on-accent`}
        >
          Go to cases
        </Link>
      ) : (
        <div className="flex gap-4">
          <Link
            to="?auth=login"
            className={`${CTA} border-accent text-accent hover:bg-accent
              hover:text-on-accent`}
          >
            Sign in
          </Link>
          <Link
            to="?auth=register"
            className={`${CTA} border-accent-2 text-accent-2
              hover:bg-accent-2 hover:text-on-accent`}
          >
            Register
          </Link>
        </div>
      )}
    </section>
  )
}
