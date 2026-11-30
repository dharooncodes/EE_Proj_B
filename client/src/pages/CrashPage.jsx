// Author:      Wajid Ali Saleem Chaudhry
// Description: Shown if a page throws while rendering, instead of a
//              blank screen. Details stay in the console, not on screen.

import { useEffect } from "react"
import { useRouteError } from "react-router"
import { usePageTitle } from "../lib/usePageTitle.js"

// Apology with a way back; logs the error for developers
export function CrashPage() {
  const error = useRouteError()
  usePageTitle("Something went wrong")

  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center
        gap-4 p-6 text-center"
    >
      <h1 className="font-serif text-3xl uppercase tracking-wide">
        Something went wrong
      </h1>
      <p className="max-w-md text-muted">
        This page hit an unexpected problem. Your progress is saved on the
        server — reload to carry on.
      </p>
      <a
        href="/"
        className="font-semibold uppercase tracking-wider text-accent
          hover:underline"
      >
        Back to start
      </a>
    </main>
  )
}
