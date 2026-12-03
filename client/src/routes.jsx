// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's route table, shared by the browser router
//              and the memory routers used in tests.

import { RequireAuth } from "./auth/RequireAuth.jsx"
import { RequireRole } from "./auth/RequireRole.jsx"
import { Loading } from "./components/Loading.jsx"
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

// The tab title a route starts with; pages named by their data
// replace it with usePageTitle
const titled = (title) => ({ title })

// A route whose page loads only when first visited, so players never
// download the staff pages. load() imports the module; name is the
// component it exports.
const lazyPage = (path, title, load, name) => ({
  path,
  handle: titled(title),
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
    // Shown while a page that loads on first visit arrives
    hydrateFallbackElement: <Loading />,
    children: [
      {
        path: "/",
        element: <Landing />,
        handle: titled("Home"),
      },
      {
        path: "/about",
        element: <About />,
        handle: titled("About us"),
      },
      // Placeholder legal pages (C1), loaded on first visit
      lazyPage(
        "/legal/:doc",
        "Legal",
        () => import("./pages/Legal.jsx"),
        "Legal",
      ),
      {
        path: "/auth/callback",
        element: <AuthCallback />,
        handle: titled("Email verification"),
      },
      {
        path: "/reset-password",
        element: <ResetPassword />,
        handle: titled("Reset password"),
      },
      {
        // Player pages: signed in with a profile
        element: <RequireAuth />,
        children: [
          {
            path: "/disciplines",
            element: <Disciplines />,
            handle: titled("Cases"),
          },
          {
            path: "/disciplines/:slug",
            element: <CaseList />,
            handle: titled("Cases in this specialty"),
          },
          {
            path: "/history",
            element: <History />,
            handle: titled("History"),
          },
          {
            path: "/leaderboard",
            element: <Leaderboard />,
            handle: titled("Leaderboard"),
          },
          {
            path: "/play/:sessionId",
            element: <PlayRoute />,
            handle: titled("Case"),
          },
          {
            path: "/profile",
            element: <Profile />,
            handle: titled("Your profile"),
          },
          {
            path: "/settings",
            element: <Settings />,
            handle: titled("Settings"),
          },
          staffArea(AUTHOR_ROLES, [
            lazyPage(
              "/author",
              "Your cases",
              () => import("./author/AuthorCases.jsx"),
              "AuthorCases",
            ),
            lazyPage(
              "/author/cases/new",
              "New case",
              () => import("./author/CaseEditor.jsx"),
              "CaseEditor",
            ),
            lazyPage(
              "/author/cases/:caseId/preview",
              "Case preview",
              () => import("./author/CasePreview.jsx"),
              "CasePreview",
            ),
            lazyPage(
              "/author/cases/:caseId",
              "Case editor",
              () => import("./author/CaseEditor.jsx"),
              "CaseEditor",
            ),
          ]),
          staffArea(REVIEW_ROLES, [
            lazyPage(
              "/review",
              "Review queue",
              () => import("./review/ReviewQueue.jsx"),
              "ReviewQueue",
            ),
          ]),
          staffArea(ORG_ADMIN_ROLES, [
            lazyPage(
              "/org",
              "University",
              () => import("./org/OrgPortal.jsx"),
              "OrgPortal",
            ),
          ]),
          staffArea(ADMIN_ROLES, [
            lazyPage(
              "/admin",
              "Admin centre",
              () => import("./admin/AdminCentre.jsx"),
              "AdminCentre",
            ),
          ]),
        ],
      },
      {
        path: "*",
        element: <NotFound />,
        handle: titled("Page not found"),
      },
    ],
  },
]
