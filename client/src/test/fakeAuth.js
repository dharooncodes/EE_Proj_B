// Author:      Wajid Ali Saleem Chaudhry
// Description: In-memory stand-in for the Supabase Auth client, so
//              tests control the session and inspect auth calls.

import { vi } from "vitest"
import { TERMS_VERSION } from "../content/legal.js"

const listeners = new Set()
const ok = { data: {}, error: null }

// A session as Supabase returns it; accepted = ticked the terms and
// age boxes at sign-up
export function makeSession({ accepted = true } = {}) {
  return {
    access_token: "test-token",
    user: {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-000000000001",
      email: "player@example.com",
      user_metadata: accepted
        ? {
            accepted_terms: true,
            terms_version: TERMS_VERSION,
            age_confirmed: 16,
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

  signOut: vi.fn(async () => {
    fakeAuth.setSession(null)
    return { error: null }
  }),

  signInWithPassword: vi.fn(),
  signUp: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
}

// An Auth error result with this code, as auth-js resolves it
export const authFailure = (code) => ({
  data: {},
  error: { code, message: code },
})
