// Author:      Wajid Ali Saleem Chaudhry
// Description: Test-only token issuer — a throwaway ES256 key standing
//              in for Supabase's, so tests can mint valid, expired or
//              tampered access tokens for any user id.

import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { createTokenVerifier } from "../../src/auth/verifyToken.js"

export const ISSUER = "http://127.0.0.1:54321/auth/v1"
export const AUDIENCE = "authenticated"

// Key pair plus helpers to sign tokens and verify them like the API
export async function createTestIssuer() {
  const { privateKey, publicKey } = await generateKeyPair("ES256")
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "ES256" }
  const keySet = createLocalJWKSet({ keys: [jwk] })

  // Signed token for userId; overrides change any claim or header
  async function sign(userId, { claims = {}, header = {}, key } = {}) {
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({
      sub: userId,
      role: "authenticated",
      is_anonymous: false,
      iss: ISSUER,
      aud: AUDIENCE,
      iat: now,
      exp: now + 3600,
      ...claims,
    })
      .setProtectedHeader({ alg: "ES256", kid: "test", ...header })
      .sign(key ?? privateKey)
  }

  // Authorization header value for userId
  const bearer = async (userId, options) =>
    `Bearer ${await sign(userId, options)}`

  const verifyToken = createTokenVerifier({
    issuer: ISSUER,
    audience: AUDIENCE,
    keySet,
  })

  return { sign, bearer, verifyToken }
}
