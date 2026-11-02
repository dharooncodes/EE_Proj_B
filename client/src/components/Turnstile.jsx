// Author:      Wajid Ali Saleem Chaudhry
// Description: Cloudflare Turnstile CAPTCHA widget (S4) — loads the
//              script once and reports each token (null on expiry).

import { useEffect, useRef } from "react"

const SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY

let scriptPromise = null

// Load Cloudflare's script on first use; later calls share it
function loadTurnstile() {
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => resolve(window.turnstile)
    script.onerror = () => {
      scriptPromise = null // let a later mount retry
      reject(new Error("Turnstile failed to load"))
    }
    document.head.append(script)
  })
  return scriptPromise
}

// The widget. Tokens are single-use: remount it (change its key)
// after each attempt to get a fresh one.
export function Turnstile({ onToken, onError }) {
  const container = useRef(null)
  // Latest callbacks, without re-rendering the widget when they change
  const callbacks = useRef({ onToken, onError })
  useEffect(() => {
    callbacks.current = { onToken, onError }
  })

  useEffect(() => {
    let widgetId = null
    let cancelled = false

    loadTurnstile()
      .then((turnstile) => {
        if (cancelled) return
        widgetId = turnstile.render(container.current, {
          sitekey: SITE_KEY,
          callback: (token) => callbacks.current.onToken(token),
          "expired-callback": () => callbacks.current.onToken(null),
          "error-callback": () => callbacks.current.onError?.(),
        })
      })
      .catch(() => callbacks.current.onError?.())

    return () => {
      cancelled = true
      if (widgetId !== null) window.turnstile?.remove(widgetId)
    }
  }, [])

  return <div ref={container} className="min-h-[65px]" />
}
