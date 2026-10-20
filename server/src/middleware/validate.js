// Author:      Wajid Ali Saleem Chaudhry
// Description: Request validation (S13) — bodies must match a zod
//              schema or the request is refused with 400; ids in the
//              URL must be UUIDs or the resource is simply not found.

import { z } from "zod"
import { HttpError, notFound } from "./errors.js"

const uuid = z.uuid()

// Replace req.body with the parsed value (unknown keys stripped)
export function validateBody(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {})
    if (!result.success) {
      const issue = result.error.issues[0]
      const field = issue.path.join(".") || "body"
      return next(
        new HttpError(400, "INVALID_INPUT", `${field}: ${issue.message}`),
      )
    }
    req.body = result.data
    next()
  }
}

// 404 (not 400) for a malformed id, so bad ids look like missing ones
export function validateIdParam(what) {
  return (req, _res, next) => {
    if (!uuid.safeParse(req.params.id).success) return next(notFound(what))
    next()
  }
}
