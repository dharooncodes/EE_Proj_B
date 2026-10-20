// Author:      Wajid Ali Saleem Chaudhry
// Description: Turns every error into a small JSON reply with a stable
//              code. Unexpected errors get a generic 500 and are
//              logged without tokens or request bodies (S20).

import { DomainError } from "../domain/errors.js"

// An error with an HTTP status the client is allowed to see
export class HttpError extends Error {
  // Store status and machine-readable code alongside the message
  constructor(status, code, message) {
    super(message)
    this.name = "HttpError"
    this.status = status
    this.code = code
  }
}

// Shorthand for the 404 used whenever a row is missing OR not the
// caller's — the two must look identical (S6, S7)
export const notFound = (what) =>
  new HttpError(404, "NOT_FOUND", `${what} not found`)

// Domain rule codes that are the client's fault rather than a state
// conflict; everything else a rule refuses is a 409
const DOMAIN_STATUS = Object.freeze({
  FORBIDDEN: 403,
  PUBLIC_NEEDS_ADMIN: 403,
  WRONG_CASE: 400,
  INVALID_ACTION_KIND: 400,
  INVALID_CONFIDENCE: 400,
})

// Status, code and message to send for an error
function describe(error) {
  if (error instanceof HttpError) {
    return [error.status, error.code, error.message]
  }
  if (error instanceof DomainError) {
    const status = DOMAIN_STATUS[error.code] ?? 409
    return [status, error.code, error.message]
  }
  // Raised by express.json() for malformed or oversized bodies (S13)
  if (error.type === "entity.parse.failed") {
    return [400, "INVALID_JSON", "Request body is not valid JSON"]
  }
  if (error.type === "entity.too.large") {
    return [413, "BODY_TOO_LARGE", "Request body is too large"]
  }
  return null
}

// Final Express error handler; log is injectable so tests stay quiet
export function errorHandler(log = console.error) {
  // Express spots error handlers by their four parameters
  return (error, req, res, _next) => {
    const known = describe(error)
    if (known) {
      const [status, code, message] = known
      return res.status(status).json({ error: { code, message } })
    }
    // Method and path only: headers hold the token, bodies hold notes
    log(`${req.method} ${req.path} failed:`, error)
    res.status(500).json({
      error: { code: "INTERNAL", message: "Something went wrong" },
    })
  }
}

// Catch-all for routes that do not exist
export function unknownRoute(_req, _res, next) {
  next(new HttpError(404, "NOT_FOUND", "Route not found"))
}
