// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's route table, shared by the browser router
//              and the memory routers used in tests.

import { RequireAuth } from "./auth/RequireAuth.jsx"
import { RequireRole } from "./auth/RequireRole.jsx"
import { AppShell } from "./layout/AppShell.jsx"
import { About } from "./pages/About.jsx"
import { AuthCallback } from "./pages/AuthCallback.jsx"
import { CaseList } from "./pages/CaseList.jsx"
import { CrashPage } from "./pages/CrashPage.jsx"
import { Disciplines } from "./pages/Disciplines.jsx"
import { History } from "./pages/History.jsx"
import { Landing } from "./pages/Landing.jsx"
import { Leaderboard } from "./pages/Leaderboard.jsx"
import { NotFound } from "./pages/NotFound.jsx"
import { PlayRoute } from "./pages/Play.jsx"
import { Profile } from "./pages/Profile.jsx"
import { Settings } from "./pages/Settings.jsx"
import { ResetPassword } from "./pages/ResetPassword.jsx"
import {
  ADMIN_ROLES,
  AUTHOR_ROLES,
  ORG_ADMIN_ROLES,
  REVIEW_ROLES,
} from "./lib/roles.js"

// A route whose page loads only when first visited, so players never
// download the staff pages. load() imports the module; name is the
// component it exports.
const lazyPage = (path, load, name) => ({
  path,
  lazy: async () => ({ Component: (await load())[name] }),
})

// Staff pages behind a role guard
const staffArea = (roles, children) => ({
  element: <RequireRole roles={roles} />,
  children,
})

export const routes = [
  {
    element: <AppShell />,
    // Any page that throws while rendering lands here
    errorElement: <CrashPage />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/about", element: <About /> },
      // Placeholder legal pages (C1), loaded on first visit
      lazyPage("/legal/:doc", () => import("./pages/Legal.jsx"), "Legal"),
      { path: "/auth/callback", element: <AuthCallback /> },
      { path: "/reset-password", element: <ResetPassword /> },
      {
        // Player pages: signed in with a profile
        element: <RequireAuth />,
        children: [
          { path: "/disciplines", element: <Disciplines /> },
          { path: "/disciplines/:slug", element: <CaseList /> },
          { path: "/history", element: <History /> },
          { path: "/leaderboard", element: <Leaderboard /> },
          { path: "/play/:sessionId", element: <PlayRoute /> },
          { path: "/profile", element: <Profile /> },
          { path: "/settings", element: <Settings /> },
          staffArea(AUTHOR_ROLES, [
            lazyPage(
              "/author",
              () => import("./author/AuthorCases.jsx"),
              "AuthorCases",
            ),
            lazyPage(
              "/author/cases/new",
              () => import("./author/CaseEditor.jsx"),
              "CaseEditor",
            ),
            lazyPage(
              "/author/cases/:caseId/preview",
              () => import("./author/CasePreview.jsx"),
              "CasePreview",
            ),
            lazyPage(
              "/author/cases/:caseId",
              () => import("./author/CaseEditor.jsx"),
              "CaseEditor",
            ),
          ]),
          staffArea(REVIEW_ROLES, [
            lazyPage(
              "/review",
              () => import("./review/ReviewQueue.jsx"),
              "ReviewQueue",
            ),
          ]),
          staffArea(ORG_ADMIN_ROLES, [
            lazyPage("/org", () => import("./org/OrgPortal.jsx"), "OrgPortal"),
          ]),
          staffArea(ADMIN_ROLES, [
            lazyPage(
              "/admin",
              () => import("./admin/AdminCentre.jsx"),
              "AdminCentre",
            ),
          ]),
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]
