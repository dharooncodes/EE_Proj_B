// Author:      Wajid Ali Saleem Chaudhry
// Description: Settings — the moving ECG line and the font set (saved
//              on the account, each change straight away) and the
//              starting theme (saved on this device, like the header
//              toggle).

import { useProfile, useUpdateSettings } from "../auth/profile.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { errorText } from "../lib/errors.js"
import { useTheme } from "../theme/theme.js"
import { DEFAULT_SETTINGS, FONTS } from "../theme/uiSettings.js"

const PANEL = "rounded-2xl border border-line bg-panel p-6"
const HEADING = "font-serif text-2xl font-bold"

// On/off switch for the ECG line behind the page
function EcgSwitch({ on, onChange }) {
  return (
    <div className="flex items-center justify-between gap-5">
      <div className="min-w-0">
        <p id="ecg-label" className="font-bold">
          Moving ECG line
        </p>
        <p id="ecg-help" className="mt-1 text-sm text-muted">
          A heartbeat trace drifts slowly behind the page. It stays still if
          your device asks for reduced motion.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="ecg-label"
        aria-describedby="ecg-help"
        onClick={() => onChange(!on)}
        className={`relative h-8 w-14 shrink-0 rounded-full border transition
          ${on ? "border-accent bg-accent" : "border-line-strong bg-field"}`}
      >
        <span
          aria-hidden="true"
          className={`absolute top-0.5 h-6 w-6 rounded-full bg-ink
            transition-[left] ${on ? "left-7" : "left-0.5"}`}
        />
      </button>
    </div>
  )
}

// One radio card per font set, each previewed in its own heading face
function FontPicker({ value, onChange }) {
  return (
    <fieldset className="mt-4">
      <legend className="sr-only">Font</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {FONTS.map((font) => {
          const checked = font.id === value
          return (
            <label
              key={font.id}
              className={`flex cursor-pointer items-center gap-4 rounded-xl
                border p-4 transition has-[:focus-visible]:outline-2
                has-[:focus-visible]:outline-ring ${
                  checked
                    ? "border-accent-2 bg-accent-2-soft"
                    : "border-line-strong bg-field hover:border-accent"
                }`}
            >
              <input
                type="radio"
                name="font"
                value={font.id}
                checked={checked}
                onChange={() => onChange(font.id)}
                className="sr-only"
              />
              <span
                aria-hidden="true"
                className="flex h-13 w-13 shrink-0 items-center justify-center
                  rounded-lg bg-page text-2xl font-bold"
                style={{ fontFamily: font.sample }}
              >
                Aa
              </span>
              <span className="min-w-0">
                <span className="block font-bold">{font.name}</span>
                <span className="block text-sm text-muted">
                  {font.description}
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

// Dark / Light buttons for the theme this device starts in
function ThemeChoice() {
  const { theme, toggleTheme } = useTheme()
  const options = [
    ["dark", "Dark"],
    ["light", "Light"],
  ]
  return (
    <div
      role="group"
      aria-label="Theme"
      className="mt-4 inline-flex overflow-hidden rounded-lg border
        border-line-strong text-sm font-bold"
    >
      {options.map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={theme === id}
          onClick={() => theme !== id && toggleTheme()}
          className={`min-h-11 px-5 transition first:border-r
            first:border-line-strong ${
              theme === id ? "bg-accent text-on-accent" : "text-ink-2"
            }`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// The page: background, font and theme sections
export function Settings() {
  const profile = useProfile()
  const update = useUpdateSettings()

  if (profile.isPending) return <Loading />
  if (profile.isError) {
    return (
      <LoadError
        message="Could not load your settings."
        onRetry={() => profile.refetch()}
      />
    )
  }
  const settings = { ...DEFAULT_SETTINGS, ...profile.data }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <PageHeader
        title="Your"
        accent="Settings"
        subtitle="Saved to your account, so they follow you to any device"
      />
      <p role="status" className="sr-only">
        {update.isSuccess && "Saved."}
      </p>
      {update.isError && (
        <p role="alert" className="text-sm text-danger">
          Not saved: {errorText(update.error)}
        </p>
      )}
      <section aria-labelledby="bg-heading" className={PANEL}>
        <h2 id="bg-heading" className={`${HEADING} mb-4`}>
          Background
        </h2>
        <EcgSwitch
          on={settings.ecgEnabled}
          onChange={(ecgEnabled) => update.mutate({ ecgEnabled })}
        />
      </section>
      <section aria-labelledby="font-heading" className={PANEL}>
        <h2 id="font-heading" className={HEADING}>
          Font
        </h2>
        <p className="mt-1 text-sm text-muted">
          Changes headings and body text everywhere. Numbers keep the mono font.
        </p>
        <FontPicker
          value={settings.font}
          onChange={(font) => update.mutate({ font })}
        />
      </section>
      <section aria-labelledby="theme-heading" className={PANEL}>
        <h2 id="theme-heading" className={HEADING}>
          Theme
        </h2>
        <p className="mt-1 text-sm text-muted">
          Saved on this device. The sun/moon button in the header switches it
          too.
        </p>
        <ThemeChoice />
      </section>
    </section>
  )
}
