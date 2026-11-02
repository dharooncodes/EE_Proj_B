// Author:      Wajid Ali Saleem Chaudhry
// Description: Page frame shared by every route — header with logo,
//              About, sign-in/out and theme toggle; footer with the
//              disclaimer; the sign-in modal.

import { Link, NavLink, Outlet, useLocation } from "react-router"
import { useAuth } from "../auth/auth.js"
import { AuthModal } from "../auth/AuthModal.jsx"
import { useProfile } from "../auth/profile.js"
import { DisclaimerLink } from "../components/Disclaimer.jsx"
import { ThemeToggle } from "../components/ThemeToggle.jsx"
import { STAFF_LINKS, hasRole } from "../lib/roles.js"

// Logo mark + wordmark, linking home
function Logo() {
  return (
    <Link
      to="/"
      aria-label="Diagnosis Unknown — home"
      className="flex items-center gap-2"
    >
      <span
        aria-hidden="true"
        className="flex h-8 w-8 items-center justify-center rounded-full
          border-2 border-accent text-lg font-bold text-accent"
      >
        +
      </span>
      {/* Wordmark hidden on narrow screens; the mark still links home */}
      <span
        aria-hidden="true"
        className="hidden font-serif text-sm uppercase tracking-wide sm:inline"
      >
        Diagnosis <span className="neon-text font-sans font-bold">Unknown</span>
      </span>
    </Link>
  )
}

const NAV_LINK =
  "text-sm font-semibold uppercase tracking-wider text-muted " +
  "transition hover:text-accent aria-[current=page]:text-accent"

// Links for a signed-in user: playing, their profile, and the staff
// pages their role opens (none until the profile has loaded)
function SignedInLinks() {
  const profile = useProfile()
  const role = profile.data?.role
  return (
    <>
      <NavLink to="/disciplines" className={NAV_LINK}>
        Cases
      </NavLink>
      <NavLink to="/history" className={NAV_LINK}>
        History
      </NavLink>
      {role &&
        STAFF_LINKS.filter((link) => hasRole(role, link.roles)).map((link) => (
          <NavLink key={link.to} to={link.to} className={NAV_LINK}>
            {link.label}
          </NavLink>
        ))}
      <NavLink to="/profile" className={NAV_LINK}>
        Profile
      </NavLink>
    </>
  )
}

// Cases, History, staff pages and Profile when signed in; About for
// everyone
function NavLinks() {
  const { session } = useAuth()
  return (
    <nav
      aria-label="Main"
      className="flex flex-wrap items-center gap-x-6 gap-y-2"
    >
      {session && <SignedInLinks />}
      <NavLink to="/about" className={NAV_LINK}>
        About Us
      </NavLink>
    </nav>
  )
}

// Sign Out when signed in, else open the sign-in modal on this page
// (and come back to it afterwards)
function AccountButton() {
  const { ready, session, signOut } = useAuth()
  const location = useLocation()
  const style =
    "rounded border px-4 py-2 text-sm font-semibold uppercase " +
    "tracking-wider transition"

  if (!ready) return null
  if (session) {
    return (
      <button
        type="button"
        onClick={signOut}
        className={`${style} border-accent-2 text-accent-2
          hover:bg-accent-2 hover:text-on-accent`}
      >
        Sign Out
      </button>
    )
  }
  return (
    <Link
      to={{
        pathname: location.pathname,
        search: `?auth=login&next=${encodeURIComponent(
          location.pathname + location.search,
        )}`,
      }}
      className={`${style} border-accent text-accent hover:bg-accent
        hover:text-on-accent`}
    >
      Register / Sign In
    </Link>
  )
}

// Header, routed page, footer
export function AppShell() {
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
        className="flex flex-wrap items-center justify-between gap-4
          border-b border-line bg-page/80 px-4 py-3 backdrop-blur-md
          sm:px-6 sm:py-4"
      >
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Logo />
          <span aria-hidden="true" className="hidden text-muted md:inline">
            |
          </span>
          <NavLinks />
        </div>
        <div className="flex items-center gap-4">
          <AccountButton />
          <ThemeToggle />
        </div>
      </header>

      <main id="main" className="flex flex-1 flex-col">
        <Outlet />
      </main>

      <footer
        className="flex items-center justify-between gap-4 border-t
          border-line bg-page/80 px-4 py-3 text-xs tracking-wider
          text-muted backdrop-blur-md sm:px-6"
      >
        <DisclaimerLink />
        <span>&copy; 2026 EmberEngine.gg</span>
      </footer>
      <AuthModal />
    </div>
  )
}
