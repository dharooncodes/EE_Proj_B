// Author:      Wajid Ali Saleem Chaudhry
// Description: Landing spot for the email verification link — the
//              auth client exchanges its code, then the player moves on.

import { Link, Navigate, useSearchParams } from "react-router"
import { useAuth } from "../auth/auth.js"
import { Loading } from "../components/Loading.jsx"

// Signed in by the link -> discipline grid; otherwise explain
export function AuthCallback() {
  const { ready, session } = useAuth()
  const [params] = useSearchParams()

  if (!ready) return <Loading label="Verifying your email…" />
  if (session) return <Navigate to="/disciplines" replace />

  // Opened on another device or browser (PKCE code can't be used
  // there) or an old link: the email may still be verified
  const failed = params.has("error") || params.has("error_description")
  return (
    <section className="m-auto max-w-md space-y-4 p-6 text-center">
      <h1 className="font-serif text-2xl uppercase tracking-wide">
        {failed ? "Link expired" : "Email verified"}
      </h1>
      <p className="text-muted">
        {failed
          ? "This link has expired or was already used. Sign in, or " +
            "register again to get a new one."
          : "Please sign in to continue."}
      </p>
      <Link
        to="/?auth=login"
        className="inline-block font-semibold uppercase tracking-wider
          text-accent hover:underline"
      >
        Sign in
      </Link>
    </section>
  )
}
