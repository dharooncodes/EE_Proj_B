// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's route table, shared by the browser router
//              and the memory routers used in tests.

import { AppShell } from "./layout/AppShell.jsx"
import { Landing } from "./pages/Landing.jsx"
import { NotFound } from "./pages/NotFound.jsx"

export const routes = [
  {
    element: <AppShell />,
    children: [
      { path: "/", element: <Landing /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]
