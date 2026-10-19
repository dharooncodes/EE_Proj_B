// Author:      Wajid Ali Saleem Chaudhry
// Description: DomainError — a broken game or workflow rule, carrying a
//              stable code the API maps to an HTTP status (Phase 3).

export class DomainError extends Error {
  // Store the machine-readable code alongside the human message
  constructor(code, message) {
    super(message)
    this.name = "DomainError"
    this.code = code
  }
}
