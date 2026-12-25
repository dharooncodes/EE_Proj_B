// Author:      Wajid Ali Saleem Chaudhry
// Description: Tracks the Supabase session, feeds its token to api()
//              and signs out (clearing cached data) when it expires,
//              sits idle or the account is deleted, remembering why and
//              telling the app's other tabs.

import { useQueryClient } from "@tanstack/react-query"
import { useCallback, useEffect, useRef, useState } from "react"
import { clearActivity } from "../lib/activity.js"
import { configureApi } from "../lib/api.js"
import { authClient } from "../lib/authClient.js"
import { dropOtherDrafts } from "../lib/drafts.js"
import { AuthContext } from "./auth.js"

// Tells other tabs why a session ended. Supabase tells them only that
// it did, so without this a sign-out would look like an expiry there.
const CHANNEL = "diagnosis-unknown-session-ended"

// Provide { ready, session, ended, signOut, endIdle, endDeleted } to
// the app. ended says why the last session ended without a sign-out:
// "expired", "idle" or "deleted" (null otherwise).
export function AuthProvider({ children }) {
  const queryClient = useQueryClient()
  const [state, setState] = useState({ ready: false, session: null })
  const [ended, setEnded] = useState(null)
  // Whether we know why the session ended (until the next sign-in)
  const explained = useRef(false)
  const channel = useRef(null)
  const lastUser = useRef(null)

  // Note why the session ended (null = the user signed out)
  const explain = useCallback((reason) => {
    explained.current = true
    setEnded(reason)
    // The account is gone, so nobody can come back for its drafts
    if (reason === "deleted") dropOtherDrafts()
  }, [])

  // End the session on this device (other devices keep theirs)
  const end = useCallback(
    (reason) => {
      explain(reason)
      channel.current?.postMessage(reason)
      return authClient.signOut({ scope: "local" })
    },
    [explain],
  )

  // May arrive before or after Supabase's own SIGNED_OUT; both work
  useEffect(() => {
    const opened = new BroadcastChannel(CHANNEL)
    opened.onmessage = (event) => explain(event.data)
    channel.current = opened
    return () => {
      channel.current = null
      opened.close()
    }
  }, [explain])

  useEffect(() => {
    // getSession refreshes an expired access token before returning
    configureApi({
      getToken: async () => {
        const { data } = await authClient.getSession()
        // Another tab stores a new user's session just before it tells
        // us: until then, don't send this user's calls as that one
        const userId = data.session?.user.id
        if (lastUser.current && userId !== lastUser.current) return null
        return data.session?.access_token ?? null
      },
      // Survives a sign-out: only another user's sign-in changes it
      getUser: () => lastUser.current,
      // The API rejected our token: drop it locally and say why
      onUnauthorized: (error) => {
        end(error?.code === "ACCOUNT_DELETED" ? "deleted" : "expired")
      },
    })

    const { data } = authClient.onAuthStateChange((event, session) => {
      setState({ ready: true, session })
      // Not on every event with a session: a token refresh can come
      // between asking to sign out and SIGNED_OUT
      if (event === "SIGNED_IN" || event === "PASSWORD_RECOVERY") {
        explained.current = false
        setEnded(null)
      }
      // Never show one user's unsaved edits or cached data to the
      // next, even if no sign-out came in between
      if (session) {
        const userId = session.user.id
        dropOtherDrafts(userId)
        if (lastUser.current && lastUser.current !== userId) {
          queryClient.clear()
        }
        lastUser.current = userId
      }
      // The API now accepts calls it was refusing (M4). Cached data
      // stays, so open pages and dialogs are not torn down.
      if (event === "MFA_CHALLENGE_VERIFIED") queryClient.invalidateQueries()
      if (event === "SIGNED_OUT") {
        queryClient.clear()
        clearActivity()
        // Nobody asked for this: Supabase refused to refresh it
        if (!explained.current) setEnded("expired")
      }
    })
    return () => data.subscription.unsubscribe()
  }, [queryClient, end])

  // The user asked to sign out
  const signOut = () => end(null)

  // Nobody has used the app for a while (stable: an effect uses it)
  const endIdle = useCallback(() => end("idle"), [end])

  // The account was just deleted here: sign out and say so
  const endDeleted = () => end("deleted")

  return (
    <AuthContext value={{ ...state, ended, signOut, endIdle, endDeleted }}>
      {children}
    </AuthContext>
  )
}
