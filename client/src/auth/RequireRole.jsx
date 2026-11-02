// Author:      Wajid Ali Saleem Chaudhry
// Description: Guard for staff pages, inside RequireAuth. Anyone
//              without the role sees the ordinary 404, so the page's
//              existence isn't advertised; the API refuses them anyway.

import { Outlet } from "react-router"
import { hasRole } from "../lib/roles.js"
import { NotFound } from "../pages/NotFound.jsx"
import { useProfile } from "./profile.js"

// The page if the caller's role is in roles, else Not found
export function RequireRole({ roles }) {
  const profile = useProfile()
  // RequireAuth only renders this once the profile has loaded
  return hasRole(profile.data.role, roles) ? <Outlet /> : <NotFound />
}
