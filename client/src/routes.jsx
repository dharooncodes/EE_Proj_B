// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's route table, shared by the browser router
//              and the memory routers used in tests.

import { RequireAuth } from "./auth/RequireAuth.jsx"
import { AppShell } from "./layout/AppShell.jsx"
import { About } from "./pages/About.jsx"
import { AuthCallback } from "./pages/AuthCallback.jsx"
import { CaseList } from "./pages/CaseList.jsx"
import { CrashPage } from "./pages/CrashPage.jsx"
import { Disciplines } from "./pages/Disciplines.jsx"
import { History } from "./pages/History.jsx"
import { Landing } from "./pages/Landing.jsx"
import { NotFound } from "./pages/NotFound.jsx"
import { PlayRoute } from "./pages/Play.jsx"
import { ResetPassword } from "./pages/ResetPassword.jsx"

export const routes = [
  {
    element: <AppShell />,
    // Any page that throws while rendering lands here
    errorElement: <CrashPage />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/about", element: <About /> },
      { path: "/auth/callback", element: <AuthCallback /> },
      { path: "/reset-password", element: <ResetPassword /> },
      {
        // Player pages: signed in with a profile
        element: <RequireAuth />,
        children: [
          { path: "/disciplines", element: <Disciplines /> },
          { path: "/disciplines/:slug", element: <CaseList /> },
          { path: "/history", element: <History /> },
          { path: "/play/:sessionId", element: <PlayRoute /> },
        ],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]
