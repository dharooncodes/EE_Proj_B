// Author:      Wajid Ali Saleem Chaudhry
// Description: Supabase Auth client — the browser's only link to
//              Supabase. It holds the anon key, never a data client.

import { AuthClient } from "@supabase/auth-js"

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY // public (S18)

// PKCE: email links carry a one-time code that only this browser can
// exchange, never tokens in the URL. detectSessionInUrl does the
// exchange when /auth/callback or /reset-password loads.
export const authClient = new AuthClient({
  url: `${SUPABASE_URL}/auth/v1`,
  headers: { apikey: ANON_KEY },
  storageKey: "diagnosis-unknown-auth",
  flowType: "pkce",
  autoRefreshToken: true,
  persistSession: true,
  detectSessionInUrl: true,
})
