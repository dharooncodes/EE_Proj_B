// Author:      Wajid Ali Saleem Chaudhry
// Description: Tracks the Supabase session, feeds its token to api()
//              and signs out (clearing cached data) when it expires or
//              the account is deleted, remembering why.

import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { configureApi } from "../lib/api.js"
import { authClient } from "../lib/authClient.js"
import { AuthContext } from "./auth.js"

// Provide { ready, session, ended, signOut, endDeleted } to the app.
// ended says why the last session ended without a sign-out: "expired"
// or "deleted" (null otherwise).
export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [state, setState] = useState({ ready: false, session: null })
  const [ended, setEnded] = useState(null)

  useEffect(() => {
    // getSession refreshes an expired access token before returning
    configureApi({
      getToken: async () => {
        const { data } = await authClient.getSession()
        return data.session?.access_token ?? null
      },
      // The API rejected our token: drop it locally and say why
      onUnauthorized: (error) => {
        setEnded(error?.code === "ACCOUNT_DELETED" ? "deleted" : "expired")
        authClient.signOut({ scope: "local" })
      },
    })

    const { data } = authClient.onAuthStateChange((event, session) => {
      setState({ ready: true, session })
      if (event === "SIGNED_IN") setEnded(null)
      // The API now accepts calls it was refusing (M4). Cached data
      // stays, so open pages and dialogs are not torn down.
      if (event === "MFA_CHALLENGE_VERIFIED") queryClient.invalidateQueries()
      // Never show one player's cached data to the next
      if (event === "SIGNED_OUT") queryClient.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [queryClient])

  // Sign out on this device (other devices keep their sessions)
  const signOut = () => authClient.signOut({ scope: "local" })

  // The account was just deleted here: sign out and say so
  const endDeleted = () => {
    setEnded("deleted")
    return authClient.signOut({ scope: "local" })
  }

  return (
    <AuthContext value={{ ...state, ended, signOut, endDeleted }}>
      {children}
    </AuthContext>
  )
}
