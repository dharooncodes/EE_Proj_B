// Author:      Wajid Ali Saleem Chaudhry
// Description: Footer button that stops and restarts the moving ECG
//              line (WCAG 2.2.2), signed in or out. The same setting
//              as the switch on the Settings page.

import { useState } from "react"
import { useAuth } from "../auth/auth.js"
import { useProfile, useUpdateSettings } from "../auth/profile.js"
import { applySettings, readCachedSettings } from "../theme/uiSettings.js"

// The button; reduced motion already stops the line, so there is then
// nothing to pause
function ToggleButton({ on, onToggle }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="min-h-6 transition hover:text-accent motion-reduce:hidden"
    >
      {on ? "Pause animation" : "Play animation"}
    </button>
  )
}

// Saves to this device only
function DeviceToggle() {
  const [, redraw] = useState(0)
  const on = readCachedSettings().ecgEnabled

  // Flip the cached setting and show it
  const toggle = () => {
    applySettings({ ...readCachedSettings(), ecgEnabled: !on })
    redraw((count) => count + 1)
  }

  return <ToggleButton on={on} onToggle={toggle} />
}

// Saves to the account; an account with no profile yet uses the device
function AccountToggle() {
  const profile = useProfile().data
  const update = useUpdateSettings()
  if (!profile) return <DeviceToggle />
  const on = profile.ecgEnabled ?? true

  return (
    <ToggleButton on={on} onToggle={() => update.mutate({ ecgEnabled: !on })} />
  )
}

// Only a signed-in visitor has a profile to ask for
export function EcgToggle() {
  const { session } = useAuth()
  return session ? <AccountToggle /> : <DeviceToggle />
}
