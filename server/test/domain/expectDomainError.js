// Author:      Wajid Ali Saleem Chaudhry
// Description: Test helper — asserts a call throws a DomainError with
//              the given code.

import { expect } from "vitest"

import { DomainError } from "../../src/domain/errors.js"

// Call fn and assert it throws a DomainError carrying this code
export function expectDomainError(fn, code) {
  let thrown
  try {
    fn()
  } catch (error) {
    thrown = error
  }
  expect(thrown, `expected ${code} to be thrown`).toBeInstanceOf(DomainError)
  expect(thrown.code).toBe(code)
}
