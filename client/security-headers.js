// Author:      Wajid Ali Saleem Chaudhry
// Description: Security headers for the app page (S16), built from the
//              page itself: the one inline script (the theme setter) is
//              allowed by its SHA-256, so no stored hash can go stale.
//              Used by the Vite preview server and the production build.

import { createHash } from "node:crypto"

// Cloudflare Turnstile loads its script and iframe from here
const TURNSTILE = "https://challenges.cloudflare.com"

// Classic inline <script> bodies (no src) in an HTML page
export function inlineScripts(html) {
  const found = []
  for (const match of html.matchAll(
    /<script(\s[^>]*)?>([\s\S]*?)<\/script>/g,
  )) {
    const attributes = match[1] ?? ""
    if (!/\ssrc=/.test(attributes)) found.push(match[2])
  }
  return found
}

// CSP source allowing a script with exactly this text
export function scriptHash(text) {
  const digest = createHash("sha256").update(text, "utf8").digest("base64")
  return `'sha256-${digest}'`
}

// Every header for the page. https adds upgrade-insecure-requests,
// which would break plain-http local calls if sent there.
export function pageHeaders({ html, supabaseUrl, https = false }) {
  const scripts = inlineScripts(html)
  if (scripts.length !== 1) {
    throw new Error(
      `index.html must have exactly one inline script, found ${scripts.length}`,
    )
  }
  if (!supabaseUrl) throw new Error("Supabase URL is required for the CSP")

  const policy = [
    "default-src 'self'",
    `script-src 'self' ${scriptHash(scripts[0])} ${TURNSTILE}`,
    `frame-src ${TURNSTILE}`,
    `connect-src 'self' ${new URL(supabaseUrl).origin}`,
    "img-src 'self' data:",
    "style-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  if (https) policy.push("upgrade-insecure-requests")

  return {
    "Content-Security-Policy": policy.join("; "),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  }
}
