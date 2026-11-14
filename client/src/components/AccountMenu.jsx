// Author:      Wajid Ali Saleem Chaudhry
// Description: Header menus for a signed-in user — the account menu
//              (profile, theme, sign out) and the Staff menu, which
//              only appears for staff roles.

import { NavLink } from "react-router"
import { useAuth } from "../auth/auth.js"
import { useProfile } from "../auth/profile.js"
import { STAFF_LINKS, hasRole } from "../lib/roles.js"
import { useTheme } from "../theme/theme.js"
import { Dropdown, MENU_ITEM } from "./Dropdown.jsx"

// Up to two initials from the display name, else the email's first
// letter; "?" while the profile loads
function initials(profile) {
  const name = profile?.displayName?.trim()
  if (name) {
    const words = name.split(/\s+/)
    const letters = words.length > 1 ? words[0][0] + words.at(-1)[0] : name[0]
    return letters.toUpperCase()
  }
  return profile?.email?.[0]?.toUpperCase() ?? "?"
}

// Round avatar button opening Profile, the theme switch and Sign Out
export function AccountMenu() {
  const { signOut } = useAuth()
  const { theme, toggleTheme } = useTheme()
  const profile = useProfile().data
  const next = theme === "light" ? "dark" : "light"

  return (
    <Dropdown
      label={
        <>
          <span className="sr-only">Account menu</span>
          <span aria-hidden="true">{initials(profile)}</span>
        </>
      }
      panelLabel="Account"
      buttonClassName="flex h-10 w-10 items-center justify-center
        rounded-full border-2 border-accent bg-panel text-sm font-extrabold
        text-ink transition hover:bg-field"
    >
      {profile && (
        <div className="border-b border-line px-3 pb-3 pt-2">
          <p className="truncate font-bold">
            {profile.displayName || profile.email}
          </p>
          {profile.displayName && (
            <p className="truncate font-mono text-xs text-muted">
              {profile.email}
            </p>
          )}
        </div>
      )}
      <NavLink to="/profile" className={`${MENU_ITEM} mt-1.5`}>
        Profile
      </NavLink>
      <button type="button" onClick={toggleTheme} className={MENU_ITEM}>
        Switch to {next} mode
      </button>
      <button
        type="button"
        onClick={signOut}
        className={`${MENU_ITEM} mt-0.5 border-t border-line`}
      >
        Sign Out
      </button>
    </Dropdown>
  )
}

// "Staff" button listing the staff pages this role opens; nothing for
// players or while the profile loads
export function StaffMenu() {
  const role = useProfile().data?.role
  const links = role
    ? STAFF_LINKS.filter((link) => hasRole(role, link.roles))
    : []
  if (links.length === 0) return null

  return (
    <Dropdown
      label={
        <>
          Staff <span aria-hidden="true">▾</span>
        </>
      }
      panelLabel="Staff pages"
      buttonClassName="rounded-lg border border-line-strong px-3.5 py-2.5
        text-sm font-bold uppercase tracking-widest text-ink-2 transition
        hover:border-accent hover:text-ink"
    >
      {links.map((link) => (
        <NavLink key={link.to} to={link.to} className={MENU_ITEM}>
          {link.label}
        </NavLink>
      ))}
    </Dropdown>
  )
}
