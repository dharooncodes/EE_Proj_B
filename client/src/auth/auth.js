// Author:      Wajid Ali Saleem Chaudhry
// Description: Auth context and hook, the sign-in modal's views and
//              redirect rule, messages for Auth error codes, and
//              signing out other devices after a password change.

import { createContext, useContext } from "react"
import { authClient } from "../lib/authClient.js"

export const AuthContext = createContext(null)

// Shortest password Supabase accepts (supabase/config.toml)
export const MIN_PASSWORD = 8

// Views of the sign-in modal, chosen by ?auth= in the URL
export const AUTH_VIEWS = ["login", "register", "forgot"]

// { ready, session, ended, signOut, endIdle, endDeleted } (inside
// AuthProvider)
export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error("useAuth needs an AuthProvider")
  return value
}

// Where to go after signing in: ?next= if it is a path on this site,
// else the discipline grid. "//x" and "/\x" both mean another origin
// to a browser, so they are refused (no open redirect).
export function safeNext(next) {
  const local = /^\/(?![/\\])/.test(next ?? "")
  return local ? next : "/disciplines"
}

// --- Error messages ---

// Supabase Auth error code -> what the player is told. Sign-in says
// the same thing for a wrong email or password (no account probing).
const MESSAGES = {
  invalid_credentials: "Wrong email or password.",
  email_not_confirmed:
    "Please verify your email first — check your inbox for the link.",
  captcha_failed: "The human check failed. Please try it again.",
  weak_password: "Choose a longer password (at least 8 characters).",
  same_password: "Your new password must differ from the old one.",
  current_password_invalid: "Your current password is wrong.",
  mfa_verification_failed:
    "That code didn't work. Wait for the next one and try again.",
  mfa_challenge_expired: "That took too long. Enter the current code.",
  insufficient_aal: "Enter your authenticator code first.",
  over_request_rate_limit: "Too many attempts. Wait a minute and retry.",
  over_email_send_rate_limit:
    "Too many emails sent. Wait a few minutes and retry.",
  others_signout_failed:
    "Your password was changed, but other devices could not be signed " +
    "out. Please try signing them out again.",
}

// Our own code for a failed "sign out other devices" step
export const OTHERS_FAILED = "others_signout_failed"

// End every other session after a password change; resolves to an
// error to show when Supabase refuses, else null
export async function signOutOthers() {
  try {
    const { error } = await authClient.signOut({ scope: "others" })
    return error ? { code: OTHERS_FAILED } : null
  } catch {
    return { code: OTHERS_FAILED }
  }
}

// Message for an Auth error (or anything thrown while calling it)
export function authErrorMessage(error) {
  return MESSAGES[error?.code] ?? "Something went wrong. Please try again."
}
