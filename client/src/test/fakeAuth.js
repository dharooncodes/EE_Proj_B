// Author:      Wajid Ali Saleem Chaudhry
// Description: In-memory stand-in for the Supabase Auth client, so
//              tests control the session and inspect auth calls.

import { vi } from "vitest"
import { TERMS_VERSION } from "../content/legal.js"

const listeners = new Set()
const ok = { data: {}, error: null }

// A session as Supabase returns it; accepted = ticked the terms and
// age boxes at sign-up; id = the user's
export function makeSession({
  accepted = true,
  id = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
} = {}) {
  return {
    access_token: "test-token",
    user: {
      id,
      email: "player@example.com",
      user_metadata: accepted
        ? {
            accepted_terms: true,
            terms_version: TERMS_VERSION,
            age_confirmed: 18,
          }
        : {},
    },
  }
}

export const fakeAuth = {
  session: null,

  // Change the session and tell every listener, like Supabase does
  setSession(session, event = session ? "SIGNED_IN" : "SIGNED_OUT") {
    fakeAuth.session = session
    for (const listener of listeners) listener(event, session)
  },

  // Back to signed out with default (successful) responses
  reset() {
    fakeAuth.session = null
    listeners.clear()
    fakeAuth.signInWithPassword.mockResolvedValue(ok)
    fakeAuth.signUp.mockResolvedValue(ok)
    fakeAuth.resetPasswordForEmail.mockResolvedValue(ok)
    fakeAuth.updateUser.mockResolvedValue(ok)
    fakeAuth.refreshSession.mockResolvedValue(ok)
    resetMfa()
  },

  getSession: vi.fn(async () => ({
    data: { session: fakeAuth.session },
    error: null,
  })),

  // Reports the current session first, as INITIAL_SESSION
  onAuthStateChange: vi.fn((listener) => {
    listeners.add(listener)
    queueMicrotask(() => listener("INITIAL_SESSION", fakeAuth.session))
    return {
      data: { subscription: { unsubscribe: () => listeners.delete(listener) } },
    }
  }),

  // "others" ends other devices' sessions, never this one
  signOut: vi.fn(async (options) => {
    if (options?.scope !== "others") fakeAuth.setSession(null)
    return { error: null }
  }),

  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  refreshSession: vi.fn(),

  mfa: {
    getAuthenticatorAssuranceLevel: vi.fn(),
    listFactors: vi.fn(),
    enroll: vi.fn(),
    challengeAndVerify: vi.fn(),
    unenroll: vi.fn(),
  },
}

// A confirmed authenticator as listFactors returns it
export function makeFactor(id = "factor-1", name = "Authenticator") {
  return {
    id,
    friendly_name: name,
    factor_type: "totp",
    status: "verified",
    created_at: "2026-11-30T10:00:00Z",
  }
}

// Make listFactors report these (unfinished ones only in "all")
export function setFactors(factors) {
  fakeAuth.mfa.listFactors.mockResolvedValue({
    data: {
      all: factors,
      totp: factors.filter((factor) => factor.status === "verified"),
    },
    error: null,
  })
}

let methods = [] // how the session signed in, as the token lists it
let owesCode = false

// Answer the assurance-level call from the two settings above
function answerLevel() {
  fakeAuth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValue({
    data: {
      currentLevel: "aal1",
      nextLevel: owesCode ? "aal2" : "aal1",
      currentAuthenticationMethods: methods,
    },
    error: null,
  })
}

// Make the stored session owe a code, or not
export function setOwesCode(owed) {
  owesCode = owed
  answerLevel()
}

// Make the session one that signed in this way, minutes ago
export function setSignedInBy(method, minutes = 0) {
  const timestamp = Math.floor(Date.now() / 1000) - minutes * 60
  methods = [{ method, timestamp }]
  answerLevel()
}

// Default MFA answers: no authenticators, nothing owed, calls succeed
function resetMfa() {
  setSignedInBy("password")
  setOwesCode(false)
  setFactors([])
  fakeAuth.mfa.enroll.mockResolvedValue({
    data: {
      id: "factor-new",
      totp: {
        qr_code: "data:image/svg+xml;utf-8,<svg></svg>",
        secret: "JBSWY3DPEHPK3PXP",
      },
    },
    error: null,
  })
  // Like Supabase: an accepted code settles the session and says so
  fakeAuth.mfa.challengeAndVerify.mockImplementation(async () => {
    setOwesCode(false)
    fakeAuth.setSession(fakeAuth.session, "MFA_CHALLENGE_VERIFIED")
    return ok
  })
  fakeAuth.mfa.unenroll.mockResolvedValue(ok)
}

// An Auth error result with this code, as auth-js resolves it
export const authFailure = (code) => ({
  data: {},
  error: { code, message: code },
})
