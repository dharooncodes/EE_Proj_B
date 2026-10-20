// Author:      Wajid Ali Saleem Chaudhry
// Description: Supabase access-token verification (S2) — signature
//              against Supabase's published keys, plus expiry,
//              issuer, audience and algorithm.

import { createRemoteJWKSet, jwtVerify } from "jose"

// Supabase signs user tokens with an ES256 key; anything else
// (including "none" or a symmetric HS256 forgery) is refused
const ALGORITHMS = ["ES256"]

// Build verify(token) -> { userId }; throws on any invalid token.
// keySet is injectable so tests can sign tokens with their own key.
export function createTokenVerifier({
  jwksUrl,
  issuer,
  audience,
  keySet = createRemoteJWKSet(new URL(jwksUrl)),
}) {
  return async function verifyToken(token) {
    const { payload } = await jwtVerify(token, keySet, {
      issuer,
      audience,
      algorithms: ALGORITHMS,
    })
    // Guest sessions are not accounts; only a real user may play
    if (typeof payload.sub !== "string" || payload.is_anonymous === true) {
      throw new Error("Token has no usable subject")
    }
    // Only the id is trusted — role and org come from our users table
    // (S3), never from the token's editable user_metadata
    return { userId: payload.sub }
  }
}
