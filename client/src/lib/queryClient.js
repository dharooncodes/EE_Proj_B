// Author:      Wajid Ali Saleem Chaudhry
// Description: The app's TanStack Query client — retries only
//              failures that might succeed on a second try, and asks
//              for the terms again when they change mid-session.

import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query"
import { ApiError } from "./api.js"

const MAX_RETRIES = 2
// The profile query's key (PROFILE_KEY in auth/profile.js)
const PROFILE_KEY = ["me"]

// A 4xx will fail the same way again; network errors and 5xx may not
export function shouldRetry(failureCount, error) {
  if (error instanceof ApiError && error.status < 500) return false
  return failureCount < MAX_RETRIES
}

// Fresh client (one per app, and one per test)
export function createQueryClient() {
  // Set below; the caches' handler needs the client they belong to
  let client
  // The terms changed while the page was open (L1): reload the profile
  // so the guard shows the accept screen instead of a failing page
  const onError = (error) => {
    if (error?.code === "TERMS_OUTDATED") {
      // Exact: ["me", "stats"] would fail the same way and loop. No
      // cancel: a profile fetch already on its way is the one wanted.
      client.invalidateQueries(
        { queryKey: PROFILE_KEY, exact: true },
        { cancelRefetch: false },
      )
    }
  }
  client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: { retry: shouldRetry, refetchOnWindowFocus: false },
      // Game actions are never repeated automatically (moves cost)
      mutations: { retry: false },
    },
  })
  return client
}
