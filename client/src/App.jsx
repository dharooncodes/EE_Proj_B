// Author:      Wajid Ali Saleem Chaudhry
// Description: Root component — app-wide providers (theme, server
//              data, auth) around the router.

import { QueryClientProvider } from "@tanstack/react-query"
import { useState } from "react"
import { RouterProvider, createBrowserRouter } from "react-router"
import { AuthProvider } from "./auth/AuthProvider.jsx"
import { createQueryClient } from "./lib/queryClient.js"
import { routes } from "./routes.jsx"
import { ThemeProvider } from "./theme/ThemeProvider.jsx"

const router = createBrowserRouter(routes)

// Providers, then the routed pages
function App() {
  const [queryClient] = useState(createQueryClient)

  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  )
}

export default App
