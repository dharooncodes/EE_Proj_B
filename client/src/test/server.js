// Author:      Wajid Ali Saleem Chaudhry
// Description: Mock Service Worker server standing in for our API in
//              tests; each test adds the handlers it needs.

import { setupServer } from "msw/node"

export const server = setupServer()

// Full URL of an API path as the client requests it in tests
export const apiUrl = (path) => new URL(`/api${path}`, location.href).href
