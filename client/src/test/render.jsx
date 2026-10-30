// Author:      Wajid Ali Saleem Chaudhry
// Description: Test helpers — render a route inside the app's real
//              providers, and an axe accessibility check.

import { QueryClientProvider } from "@tanstack/react-query"
import { render } from "@testing-library/react"
import axe from "axe-core"
import { RouterProvider, createMemoryRouter } from "react-router"
import { createQueryClient } from "../lib/queryClient.js"
import { routes } from "../routes.jsx"
import { ThemeProvider } from "../theme/ThemeProvider.jsx"

// Render the app at path; returns RTL's result plus the router
export function renderRoute(path = "/") {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  const result = render(
    <ThemeProvider>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  )
  return { ...result, router }
}

// axe violations in container, as "rule: help" strings. Colour
// contrast is skipped: jsdom does no layout, so axe cannot measure it
// (contrast is checked in the real browser instead).
export async function a11yViolations(container) {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
  })
  return results.violations.map((v) => `${v.id}: ${v.help}`)
}
