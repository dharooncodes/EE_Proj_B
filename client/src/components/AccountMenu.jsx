// Author:      Wajid Ali Saleem Chaudhry
// Description: Header menus for a signed-in user — the account menu
//              (profile, settings, sign out) and the Staff menu, which
//              only appears for staff roles.

import { NavLink } from "react-router"
import { useAuth } from "../auth/auth.js"
import { useProfile } from "../auth/profile.js"
import { useStats } from "../lib/queries.js"
import { STAFF_LINKS, hasRole } from "../lib/roles.js"
import { Avatar } from "./Avatar.jsx"
import { Dropdown, MENU_ITEM } from "./Dropdown.jsx"

// Round avatar button opening Profile, Settings and Sign Out. It shows
// the name and score, never the email (it may be on a shared screen).
export function AccountMenu() {
  const { signOut } = useAuth()
  const profile = useProfile().data
  const score = useStats().data?.totalScore

  return (
    <Dropdown
      label={
        <>
          <span className="sr-only">Account menu</span>
          <Avatar profile={profile} className="h-full w-full text-sm" />
        </>
      }
      panelLabel="Account"
      buttonClassName="flex h-11 w-11 items-center justify-center
        overflow-hidden rounded-full border-2 border-line-strong bg-panel
        transition hover:border-accent"
    >
      {profile && (
        <div
          className="flex items-center gap-3 border-b border-line px-3 pb-3
            pt-2"
        >
          <Avatar profile={profile} className="h-11 w-11 text-sm" />
          <div className="min-w-0">
            <p className="truncate font-bold">
              {profile.displayName || "Your account"}
              {profile.pronouns && (
                <span className="ml-1.5 text-sm font-normal text-muted">
                  {profile.pronouns}
                </span>
              )}
            </p>
            {score !== undefined && (
              <p className="font-mono text-xs text-muted">{score} pts</p>
            )}
          </div>
        </div>
      )}
      <NavLink to="/profile" className={`${MENU_ITEM} mt-1.5`}>
        Profile
      </NavLink>
      <NavLink to="/settings" className={MENU_ITEM}>
        Settings
      </NavLink>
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
