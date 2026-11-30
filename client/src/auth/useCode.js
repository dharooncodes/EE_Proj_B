// Author:      Wajid Ali Saleem Chaudhry
// Description: The state behind an authenticator code box (M4).

import { useState } from "react"
import { authErrorMessage } from "./auth.js"
import { verifyCode } from "./mfa.js"

export const CODE_LENGTH = 6

// The typed code, busy and error; check(factorId) sends it and calls
// onVerified once it is accepted
export function useCode(onVerified) {
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  // Check the code against this authenticator
  const check = async (factorId) => {
    setBusy(true)
    setError(null)
    try {
      await verifyCode(factorId, code)
    } catch (failure) {
      setError(authErrorMessage(failure))
      setCode("")
      setBusy(false)
      return
    }
    setBusy(false)
    onVerified()
  }

  return { code, setCode, busy, error, check }
}
