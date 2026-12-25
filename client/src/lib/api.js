// Author:      Wajid Ali Saleem Chaudhry
// Description: Fetch wrapper for our API — adds the caller's token,
//              sends/parses JSON (or raw bytes, e.g. a picture) and
//              turns error bodies into ApiError.

const BASE_URL = import.meta.env.VITE_API_URL ?? "/api"

// --- Errors ---

// A non-2xx response; code is the API's error code (e.g. NOT_FOUND).
// problems lists {field, message} pairs for a case document's errors.
export class ApiError extends Error {
  // Keep the HTTP status, machine-readable code and any problems
  constructor(status, code, message, problems = null) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.problems = problems
  }
}

// --- Configuration ---

// Both set by the auth layer at start-up (configureApi).
// Where the caller's access token comes from (none until signed in)
let getToken = async () => null
// What to do when the API says the token is no longer valid
let onUnauthorized = () => {}

// Wire the token source and the 401 handler (called once at start-up)
export function configureApi(options) {
  getToken = options.getToken ?? getToken
  onUnauthorized = options.onUnauthorized ?? onUnauthorized
}

// --- Requests ---

// Parse an error body; falls back to a generic code for non-JSON
async function toApiError(res) {
  const body = await res.json().catch(() => null)
  const error = body?.error
  return new ApiError(
    res.status,
    error?.code ?? "UNKNOWN",
    error?.message ?? `Request failed (${res.status})`,
    error?.problems ?? null,
  )
}

// Call the API: api("/cases") or api("/sessions", { method, body }).
// raw sends a Blob as-is (its own type as Content-Type) instead of a
// JSON body; as: "blob" resolves to the response bytes. Otherwise
// resolves to the parsed JSON (null for 204); throws ApiError.
export async function api(
  path,
  { method = "GET", body, raw, as = "json" } = {},
) {
  const headers = { Accept: as === "blob" ? "*/*" : "application/json" }
  const token = await getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  let payload
  if (raw !== undefined) {
    headers["Content-Type"] = raw.type || "application/octet-stream"
    payload = raw
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    payload = JSON.stringify(body)
  }

  const res = await fetch(BASE_URL + path, { method, headers, body: payload })

  if (!res.ok) {
    const error = await toApiError(res)
    // Sent without a token: there was no session left to end
    if (res.status === 401 && token) onUnauthorized(error)
    throw error
  }
  if (res.status === 204) return null
  return as === "blob" ? res.blob() : res.json()
}
