// Author:      Wajid Ali Saleem Chaudhry
// Description: Who may open which part of the app. The server decides
//              for real (S3); these only pick links and route guards.

export const ROLE_LABELS = {
  admin: "Admin",
  org_admin: "Org admin",
  author: "Author",
  player: "Player",
}

// Shown wherever the person behind a case or change has deleted their
// account (the API sends their name as null only then)
export const DELETED_USER = "Deleted user"

// Write cases in their org (admins: any org)
export const AUTHOR_ROLES = ["author", "org_admin", "admin"]
// Approve, reject and unpublish
export const REVIEW_ROLES = ["org_admin", "admin"]
export const ORG_ADMIN_ROLES = ["org_admin"]
export const ADMIN_ROLES = ["admin"]

// Header links for staff, in order, with who sees each
export const STAFF_LINKS = [
  { to: "/author", label: "Author", roles: AUTHOR_ROLES },
  { to: "/review", label: "Review", roles: REVIEW_ROLES },
  { to: "/org", label: "Org", roles: ORG_ADMIN_ROLES },
  { to: "/admin", label: "Admin", roles: ADMIN_ROLES },
]

// True if role is one of roles
export const hasRole = (role, roles) => roles.includes(role)
