// Author:      Wajid Ali Saleem Chaudhry
// Description: Display settings (moving ECG line, font set). They live
//              on the account; a copy in localStorage lets the next
//              visit paint with them before the profile loads.

// Font sets offered in Settings; ids match the users.font check
export const FONTS = [
  {
    id: "classic",
    name: "Classic",
    description: "Playfair Display and DM Sans (default)",
    sample: '"Playfair Display Variable", Georgia, serif',
  },
  {
    id: "modern",
    name: "Modern",
    description: "Space Grotesk and Inter",
    sample: '"Space Grotesk Variable", sans-serif',
  },
  {
    id: "readable",
    name: "Easy read",
    description: "Atkinson Hyperlegible, made for low vision",
    sample: '"Atkinson Hyperlegible", sans-serif',
  },
  {
    id: "lexend",
    name: "Lexend",
    description: "Wider spacing that can help with dyslexia",
    sample: '"Lexend Variable", sans-serif',
  },
]

export const DEFAULT_SETTINGS = { ecgEnabled: true, font: "classic" }

const STORAGE_KEY = "ui-settings"
const FONT_IDS = FONTS.map((font) => font.id)

// Keep only known values, falling back to the defaults
function clean(settings) {
  return {
    ecgEnabled:
      typeof settings?.ecgEnabled === "boolean"
        ? settings.ecgEnabled
        : DEFAULT_SETTINGS.ecgEnabled,
    font: FONT_IDS.includes(settings?.font)
      ? settings.font
      : DEFAULT_SETTINGS.font,
  }
}

// Settings saved on this device last time, or the defaults
export function readCachedSettings() {
  try {
    return clean(JSON.parse(localStorage.getItem(STORAGE_KEY)))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

// Show the settings on <html> (no-ecg, font-<id>) and keep a copy
export function applySettings(settings) {
  const { ecgEnabled, font } = clean(settings)
  const root = document.documentElement
  root.classList.toggle("no-ecg", !ecgEnabled)
  for (const id of FONT_IDS) {
    root.classList.toggle(`font-${id}`, id === font && id !== "classic")
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ecgEnabled, font }))
  } catch {
    // Not cached; the account still has them for the next visit
  }
}
