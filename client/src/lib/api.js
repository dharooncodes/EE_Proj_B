// Author:      Wajid Ali Saleem Chaudhry
// Description: Fetch wrapper for our API — adds the caller's token,
//              sends/parses JSON and turns error bodies into ApiError.

const BASE_URL = import.meta.env.VITE_API_URL ?? "/api"

// --- Errors ---

// A non-2xx response; code is the API's error code (e.g. NOT_FOUND).
// problems lists {field, message} pairs for a case document's errors;
// retryAfter is the seconds to wait after a 429 (null otherwise).
export class ApiError extends Error {
  // Keep the HTTP status, machine-readable code, problems and wait
  constructor(status, code, message, problems = null, retryAfter = null) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
    this.problems = problems
    this.retryAfter = retryAfter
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

// Whole seconds from a Retry-After header, or null if absent or odd
function retryAfterSeconds(res) {
  const seconds = Number.parseInt(res.headers.get("Retry-After") ?? "", 10)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
}

// Parse an error body; falls back to a generic code for non-JSON
async function toApiError(res) {
  const body = await res.json().catch(() => null)
  const error = body?.error
  return new ApiError(
    res.status,
    error?.code ?? "UNKNOWN",
    error?.message ?? `Request failed (${res.status})`,
    error?.problems ?? null,
    retryAfterSeconds(res),
  )
}

// Call the API: api("/cases") or api("/sessions", { method, body }).
// Resolves to the parsed JSON (null for 204); throws ApiError.
export async function api(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" }
  const token = await getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers["Content-Type"] = "application/json"

  const res = await fetch(BASE_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!res.ok) {
    const error = await toApiError(res)
    if (res.status === 401) onUnauthorized(error)
    throw error
  }
  return res.status === 204 ? null : res.json()
}
