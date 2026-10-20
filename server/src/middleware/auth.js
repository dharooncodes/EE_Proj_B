// Author:      Wajid Ali Saleem Chaudhry
// Description: Request authentication — checks the bearer token on
//              every request (S2) and loads the caller's role and org
//              from our users table, never from the token (S3).

import { findUser } from "../db/users.js"
import { HttpError } from "./errors.js"

// "Bearer <token>" -> token; anything else -> null. The scheme name
// is case-insensitive (RFC 7235).
function bearerToken(header) {
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/i.exec(header ?? "")
  return match ? match[1] : null
}

// Require a valid Supabase token; sets req.auth = { userId }
export function authenticate(verifyToken) {
  return async (req, _res, next) => {
    const token = bearerToken(req.get("authorization"))
    if (!token) {
      return next(new HttpError(401, "UNAUTHENTICATED", "Log in first"))
    }
    try {
      req.auth = await verifyToken(token)
    } catch {
      // Same reply for expired, forged or malformed tokens
      return next(
        new HttpError(401, "UNAUTHENTICATED", "Invalid or expired token"),
      )
    }
    next()
  }
}

// Require a profile row; sets req.user = { id, role, organizationId }
export function loadUser(pool) {
  return async (req, _res, next) => {
    try {
      const user = await findUser(pool, req.auth.userId)
      if (!user) {
        // The client should call POST /me (accept terms) first
        throw new HttpError(403, "PROFILE_REQUIRED", "Create a profile")
      }
      req.user = user
      next()
    } catch (error) {
      next(error)
    }
  }
}
