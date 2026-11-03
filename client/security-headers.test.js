// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the app page's security headers (S16) — the
//              theme script's hash is read from index.html, and the
//              policy allows only what the page really loads.

import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { inlineScripts, pageHeaders, scriptHash } from "./security-headers.js"

// Tests run from client/ (npm test -w client, or npx vitest there)
const SOURCE_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8")
const SUPABASE = "https://abc.supabase.co"

// The CSP split into { directive: [sources] }
function directives(headers) {
  return Object.fromEntries(
    headers["Content-Security-Policy"].split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/)
      return [name, sources]
    }),
  )
}

describe("index.html", () => {
  // The CSP allows exactly one inline script by hash: the theme one
  it("has exactly one inline script", () => {
    const scripts = inlineScripts(SOURCE_HTML)
    expect(scripts).toHaveLength(1)
    expect(scripts[0]).toContain('localStorage.getItem("theme")')
  })
})

describe("scriptHash", () => {
  // Same algorithm browsers use: base64 SHA-256 of the exact text
  it("hashes the script text as browsers do", () => {
    const text = "\n  console.log(1)\n"
    const expected = createHash("sha256").update(text).digest("base64")
    expect(scriptHash(text)).toBe(`'sha256-${expected}'`)
  })
})

describe("pageHeaders", () => {
  const headers = pageHeaders({ html: SOURCE_HTML, supabaseUrl: SUPABASE })
  const csp = directives(headers)

  it("allows the theme script by its current hash", () => {
    const [theme] = inlineScripts(SOURCE_HTML)
    expect(csp["script-src"]).toContain(scriptHash(theme))
  })

  it("allows Turnstile and Supabase and nothing else outside", () => {
    expect(csp["script-src"]).toEqual([
      "'self'",
      scriptHash(inlineScripts(SOURCE_HTML)[0]),
      "https://challenges.cloudflare.com",
    ])
    expect(csp["frame-src"]).toEqual(["https://challenges.cloudflare.com"])
    expect(csp["connect-src"]).toEqual(["'self'", SUPABASE])
    expect(csp["default-src"]).toEqual(["'self'"])
    expect(csp["object-src"]).toEqual(["'none'"])
    expect(csp["base-uri"]).toEqual(["'none'"])
    expect(csp["frame-ancestors"]).toEqual(["'none'"])
    expect(csp["form-action"]).toEqual(["'self'"])
  })

  it("never allows unsafe inline code or eval", () => {
    expect(headers["Content-Security-Policy"]).not.toMatch(/unsafe-/)
  })

  // Only over HTTPS: on http://localhost it would break local calls
  it("upgrades insecure requests only over https", () => {
    expect(csp["upgrade-insecure-requests"]).toBeUndefined()
    const secure = pageHeaders({
      html: SOURCE_HTML,
      supabaseUrl: SUPABASE,
      https: true,
    })
    expect(directives(secure)["upgrade-insecure-requests"]).toEqual([])
  })

  it("sets the other protective headers", () => {
    expect(headers).toMatchObject({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    })
  })

  // A misconfigured build must fail rather than ship a broken policy
  it("refuses a page without exactly one inline script", () => {
    const two = "<script>a()</script><script>b()</script>"
    expect(() => pageHeaders({ html: two, supabaseUrl: SUPABASE })).toThrow(
      /exactly one inline script/,
    )
  })

  it("refuses a missing Supabase URL", () => {
    expect(() => pageHeaders({ html: SOURCE_HTML, supabaseUrl: "" })).toThrow(
      /Supabase URL/,
    )
  })
})
