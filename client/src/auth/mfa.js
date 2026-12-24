// Author:      Wajid Ali Saleem Chaudhry
// Description: Two-step sign-in with an authenticator app (M4) — the
//              Supabase Auth MFA calls the app uses. The API enforces
//              the rule; this only asks for the code at the right time.
//              Also tells a reset-link session from a normal sign-in.

import { useQuery } from "@tanstack/react-query"
import { authClient } from "../lib/authClient.js"

export const FACTORS_KEY = ["mfa", "factors"]

// The name an authenticator app shows beside the code
const ISSUER = "Diagnosis Unknown"

// How long after opening a reset link its form is offered. Generous, so
// a device clock that is a little wrong doesn't refuse a new link.
const RESET_LINK_SECONDS = 60 * 60

// An Auth result's data; throws its error, as react-query expects
async function unwrap(call) {
  const { data, error } = await call
  if (error) throw error
  return data
}

// True while the session still owes a code. Read from the stored
// session (no network); a failed read counts as no, since the API
// refuses the session anyway.
export async function needsCode() {
  try {
    const level = await unwrap(authClient.mfa.getAuthenticatorAssuranceLevel())
    return level.currentLevel === "aal1" && level.nextLevel === "aal2"
  } catch {
    return false
  }
}

// True if this session was opened by an emailed reset link not long
// ago. Only a hint for the page: Supabase itself refuses a new password
// without the current one in any other session (supabase/config.toml).
export async function fromResetLink() {
  try {
    const level = await unwrap(authClient.mfa.getAuthenticatorAssuranceLevel())
    const oldest = Date.now() / 1000 - RESET_LINK_SECONDS
    return level.currentAuthenticationMethods.some(
      ({ method, timestamp }) => method === "recovery" && timestamp > oldest,
    )
  } catch {
    return false
  }
}

// The confirmed authenticators, oldest first: Supabase promises no
// order, and the first one is the code box's default
async function listVerified() {
  const { totp } = await unwrap(authClient.mfa.listFactors())
  return totp.toSorted((a, b) => a.created_at.localeCompare(b.created_at))
}

// The account's authenticators that have been confirmed with a code
export function useFactors() {
  return useQuery({ queryKey: FACTORS_KEY, queryFn: listVerified })
}

// Bring the stored session up to date with the account
export const refreshSession = () => unwrap(authClient.refreshSession())

// "Authenticator", then "Authenticator 2"…: the first name not in use
function freeName(taken) {
  let name = "Authenticator"
  for (let n = 2; taken.has(name); n += 1) name = `Authenticator ${n}`
  return name
}

// Start adding an authenticator; resolves to { id, totp }. Attempts
// never confirmed are removed first, so they don't pile up or clash.
export async function enrollTotp() {
  const { all } = await unwrap(authClient.mfa.listFactors())
  const taken = new Set()
  for (const factor of all) {
    if (factor.status === "verified") taken.add(factor.friendly_name)
    else await unwrap(authClient.mfa.unenroll({ factorId: factor.id }))
  }
  return unwrap(
    authClient.mfa.enroll({
      factorType: "totp",
      issuer: ISSUER,
      friendlyName: freeName(taken),
    }),
  )
}

// Check a code; success upgrades the session to aal2
export const verifyCode = (factorId, code) =>
  unwrap(authClient.mfa.challengeAndVerify({ factorId, code }))

// Remove an authenticator, then refresh the session so it matches
export async function removeFactor(factorId) {
  await unwrap(authClient.mfa.unenroll({ factorId }))
  await refreshSession()
}
