// Author:      Wajid Ali Saleem Chaudhry
// Description: Page frame shared by every route — header with logo,
//              main nav, theme toggle and Staff/account menus (or
//              sign-in when signed out); the moving ECG line behind
//              the page; footer with the disclaimer, About and the
//              animation toggle; the sign-in modal. Also titles and
//              focuses each new page, and signs out an idle user.

import { useEffect } from "react"
import { Link, NavLink, Outlet, useLocation } from "react-router"
import { useAuth } from "../auth/auth.js"
import { IdleTimer } from "../auth/IdleTimer.jsx"
import { useProfile } from "../auth/profile.js"
import { AuthModal } from "../auth/AuthModal.jsx"
import { AccountMenu, StaffMenu } from "../components/AccountMenu.jsx"
import { DisclaimerLink } from "../components/Disclaimer.jsx"
import { LEGAL_LINKS } from "../content/legal.js"
import { ThemeToggle } from "../components/ThemeToggle.jsx"
import { applySettings } from "../theme/uiSettings.js"
import { EcgToggle } from "./EcgToggle.jsx"
import { useFocusRescue } from "./useFocusRescue.js"
import { useRouteChange } from "./useRouteChange.js"

// Logo mark + wordmark, linking home
function Logo() {
  return (
    <Link
      to="/"
      aria-label="Diagnosis Unknown — home"
      className="flex items-center gap-2"
    >
      {/* Drawn rather than a "+" glyph, which sits off-centre */}
      <svg
        aria-hidden="true"
        viewBox="0 0 34 34"
        className="h-9 w-9 shrink-0 text-accent"
      >
        <circle
          cx="17"
          cy="17"
          r="15.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M17 10.5V23.5M10.5 17H23.5"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </svg>
      {/* Wordmark hidden on narrow screens; the mark still links home */}
      <span
        aria-hidden="true"
        className="hidden font-serif uppercase tracking-wider sm:inline"
      >
        Diagnosis{" "}
        <span className="font-sans font-extrabold text-accent">Unknown</span>
      </span>
    </Link>
  )
}

const NAV_LINK =
  "border-b-[3px] border-transparent py-2.5 text-sm font-bold uppercase " +
  "tracking-widest text-muted transition hover:text-ink " +
  "aria-[current=page]:border-accent aria-[current=page]:text-ink"

// Cases, Leaderboard and History; only shown when signed in
function NavLinks() {
  return (
    <nav aria-label="Main" className="flex flex-wrap items-center gap-x-7">
      <NavLink to="/disciplines" className={NAV_LINK}>
        Cases
      </NavLink>
      <NavLink to="/leaderboard" className={NAV_LINK}>
        Leaderboard
      </NavLink>
      <NavLink to="/history" className={NAV_LINK}>
        History
      </NavLink>
    </nav>
  )
}

// Sign-in link that returns to this page afterwards
function SignInLink() {
  const location = useLocation()
  return (
    <Link
      to={{
        pathname: location.pathname,
        search: `?auth=login&next=${encodeURIComponent(
          location.pathname + location.search,
        )}`,
      }}
      className="rounded-lg border border-accent px-4 py-2.5 text-sm
        font-bold uppercase tracking-widest text-accent transition
        hover:bg-accent hover:text-on-accent"
    >
      Register / Sign In
    </Link>
  )
}

// Right side of the header: the theme toggle always, then Staff +
// account menus when signed in, else sign-in once auth is known
function HeaderActions() {
  const { ready, session } = useAuth()
  return (
    <>
      <ThemeToggle />
      {ready && session && (
        <>
          <StaffMenu />
          <AccountMenu />
        </>
      )}
      {ready && !session && <SignInLink />}
    </>
  )
}

// Seamless heartbeat trace: one beat every 300 units, eight beats
const ECG_PATH = Array.from({ length: 8 }, (_, i) => {
  const x = (n) => i * 300 + n
  return (
    `L${x(40)} 50 C${x(45)} 50 ${x(45)} 42 ${x(50)} 42 ` +
    `C${x(55)} 42 ${x(55)} 50 ${x(60)} 50 L${x(78)} 50 L${x(82)} 55 ` +
    `L${x(88)} 10 L${x(94)} 65 L${x(98)} 50 L${x(115)} 50 ` +
    `C${x(125)} 50 ${x(130)} 35 ${x(140)} 35 ` +
    `C${x(147)} 35 ${x(150)} 50 ${x(155)} 50 L${x(300)} 50`
  )
}).join(" ")

// Decorative ECG line drifting behind the page
function EcgLine() {
  return (
    <div aria-hidden="true" className="ecg-layer">
      <svg viewBox="0 0 2400 100" preserveAspectRatio="none">
        <path
          d={`M0 50 ${ECG_PATH}`}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  )
}

// Puts the account's display settings on the page whenever they load
// or change (signed in only; signed out keeps this device's copy)
function SettingsSync() {
  const profile = useProfile().data
  useEffect(() => {
    if (profile) applySettings(profile)
  }, [profile])
  return null
}

// Header, routed page, footer
export function AppShell() {
  const { session } = useAuth()
  useRouteChange()
  useFocusRescue()
  return (
    <div className="grid-bg flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4
          focus:top-4 focus:z-50 focus:rounded focus:bg-panel focus:p-2"
      >
        Skip to content
      </a>
      {session && <SettingsSync />}
      {session && <IdleTimer />}
      <EcgLine />
      <header
        className="relative z-30 flex flex-wrap items-center gap-x-9
          gap-y-1 border-b border-line bg-header
          px-4 py-3 backdrop-blur-md sm:px-10 sm:py-4"
      >
        {/* Phones: logo + menus on one row, nav full width below it */}
        <Logo />
        {session && (
          <div className="order-last w-full sm:order-none sm:mr-auto sm:w-auto">
            <NavLinks />
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          <HeaderActions />
        </div>
      </header>

      <main id="main" className="relative flex flex-1 flex-col">
        <Outlet />
      </main>

      <footer
        className="relative flex flex-wrap items-center justify-between gap-4
          border-t border-line bg-header px-4 py-3 text-xs
          tracking-wider text-muted backdrop-blur-md sm:px-10"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <DisclaimerLink className="inline-flex min-h-6 items-center" />
          {LEGAL_LINKS.map(({ doc, label }) => (
            <NavLink
              key={doc}
              to={`/legal/${doc}`}
              className="inline-flex min-h-6 items-center transition
                hover:text-accent aria-[current=page]:text-accent"
            >
              {label}
            </NavLink>
          ))}
          <NavLink
            to="/about"
            className="inline-flex min-h-6 items-center transition
              hover:text-accent aria-[current=page]:text-accent"
          >
            About Us
          </NavLink>
          <EcgToggle />
        </div>
        <span>&copy; 2026 EmberEngine.gg</span>
      </footer>
      <AuthModal />
    </div>
  )
}
