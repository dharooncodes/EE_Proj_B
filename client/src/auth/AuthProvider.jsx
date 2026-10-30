// Author:      Wajid Ali Saleem Chaudhry
// Description: Tracks the Supabase session, feeds its token to api()
//              and signs out (clearing cached data) when it expires.

import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { configureApi } from "../lib/api.js"
import { authClient } from "../lib/authClient.js"
import { AuthContext } from "./auth.js"

// Provide { ready, session, expired, signOut } to the app
export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [state, setState] = useState({ ready: false, session: null })
  const [expired, setExpired] = useState(false)

  useEffect(() => {
    // getSession refreshes an expired access token before returning
    configureApi({
      getToken: async () => {
        const { data } = await authClient.getSession()
        return data.session?.access_token ?? null
      },
      // The API rejected our token: drop it locally and say so
      onUnauthorized: () => {
        setExpired(true)
        authClient.signOut({ scope: "local" })
      },
    })

    const { data } = authClient.onAuthStateChange((event, session) => {
      setState({ ready: true, session })
      if (event === "SIGNED_IN") setExpired(false)
      // Never show one player's cached data to the next
      if (event === "SIGNED_OUT") queryClient.clear()
    })
    return () => data.subscription.unsubscribe()
  }, [queryClient])

  // Sign out on this device (other devices keep their sessions)
  const signOut = () => authClient.signOut({ scope: "local" })

  return (
    <AuthContext value={{ ...state, expired, signOut }}>{children}</AuthContext>
  )
}
