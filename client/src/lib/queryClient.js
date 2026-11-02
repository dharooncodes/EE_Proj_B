// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's TanStack Query client — retries only
//              failures that might succeed on a second try.

import { QueryClient } from "@tanstack/react-query"
import { ApiError } from "./api.js"

const MAX_RETRIES = 2

// A 4xx will fail the same way again; network errors and 5xx may not
export function shouldRetry(failureCount, error) {
  if (error instanceof ApiError && error.status < 500) return false
  return failureCount < MAX_RETRIES
}

// Fresh client (one per app, and one per test)
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, refetchOnWindowFocus: false },
      // Game actions are never repeated automatically (moves cost)
      mutations: { retry: false },
    },
  })
}
