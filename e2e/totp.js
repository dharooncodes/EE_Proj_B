// Author:      Wajid Ali Saleem Chaudhry
// Description: The six-digit code an authenticator app would show
//              (RFC 6238), so browser tests can pass two-step sign-in.

import { createHmac } from "node:crypto"

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const PERIOD_MS = 30_000

// The code for a base32 key at this moment
export function totp(secret, now = Date.now()) {
  const bits = [...secret]
    .map((char) => BASE32.indexOf(char).toString(2).padStart(5, "0"))
    .join("")
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(now / PERIOD_MS)))
  const hash = createHmac("sha1", key).update(counter).digest()
  const offset = hash.at(-1) & 0x0f
  const number = (hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000
  return String(number).padStart(6, "0")
}
