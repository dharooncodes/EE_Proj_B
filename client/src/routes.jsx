// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's route table, shared by the browser router
//              and the memory routers used in tests.

import { RequireAuth } from "./auth/RequireAuth.jsx"
import { AppShell } from "./layout/AppShell.jsx"
import { AuthCallback } from "./pages/AuthCallback.jsx"
import { Disciplines } from "./pages/Disciplines.jsx"
import { Landing } from "./pages/Landing.jsx"
import { NotFound } from "./pages/NotFound.jsx"
import { ResetPassword } from "./pages/ResetPassword.jsx"

export const routes = [
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "/auth/callback", element: <AuthCallback /> },
      { path: "/reset-password", element: <ResetPassword /> },
      {
        // Player pages: signed in with a profile
        element: <RequireAuth />,
        children: [{ path: "/disciplines", element: <Disciplines /> }],
      },
      { path: "*", element: <NotFound /> },
    ],
  },
]
