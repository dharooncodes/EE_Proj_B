// Author:      Wajid Ali Saleem Chaudhry
// Description: Reads the API's settings from the environment once at
//              startup and fails fast when a required one is missing.

// Value of a required variable; throws so a misconfigured server
// never starts half-working
function required(env, name) {
  const value = env[name]
  if (!value) throw new Error(`Missing environment variable ${name}`)
  return value
}

// Typed settings for server.js; tests build their own instead
export function loadConfig(env = process.env) {
  const supabaseUrl = required(env, "SUPABASE_URL").replace(/\/+$/, "")
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: required(env, "DATABASE_URL"),
    auth: {
      jwksUrl: `${supabaseUrl}/auth/v1/.well-known/jwks.json`,
      issuer: `${supabaseUrl}/auth/v1`,
      audience: "authenticated",
    },
  }
}
