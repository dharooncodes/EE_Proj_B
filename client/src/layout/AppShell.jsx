// Author:      Wajid Ali Saleem Chaudhry
// Description: Page frame shared by every route — header with logo,
//              About and theme toggle; footer with the disclaimer.

import { Link, Outlet } from "react-router"
import { DisclaimerLink } from "../components/Disclaimer.jsx"
import { ThemeToggle } from "../components/ThemeToggle.jsx"

// Logo mark + wordmark, linking home
function Logo() {
  return (
    <Link to="/" className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-full
          border-2 border-accent text-lg font-bold text-accent"
      >
        +
      </span>
      <span className="font-serif text-sm uppercase tracking-wide">
        Diagnosis <span className="neon-text font-sans font-bold">Unknown</span>
      </span>
    </Link>
  )
}

// Header, routed page, footer; actions = extra header controls
export function AppShell({ actions = null }) {
  return (
    <div className="grid-bg flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4
          focus:top-4 focus:z-50 focus:rounded focus:bg-panel focus:p-2"
      >
        Skip to content
      </a>
      <header
        className="flex items-center justify-between border-b border-line
          bg-page/80 px-6 py-4 backdrop-blur-md"
      >
        <div className="flex items-center gap-6">
          <Logo />
          <span aria-hidden="true" className="hidden text-muted md:inline">
            |
          </span>
          <Link
            to="/about"
            className="text-sm font-semibold uppercase tracking-wider
              text-muted transition hover:text-accent"
          >
            About Us
          </Link>
        </div>
        <div className="flex items-center gap-4">
          {actions}
          <ThemeToggle />
        </div>
      </header>

      <main id="main" className="flex flex-1 flex-col">
        <Outlet />
      </main>

      <footer
        className="flex items-center justify-between border-t border-line
          bg-page/80 px-6 py-3 text-xs tracking-wider text-muted
          backdrop-blur-md"
      >
        <DisclaimerLink />
        <span>&copy; 2026 EmberEngine.gg</span>
      </footer>
    </div>
  )
}
