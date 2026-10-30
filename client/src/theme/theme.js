// Author:      Wajid Ali Saleem Chaudhry
// Description: Theme context, the saved-theme reader and the
//              useTheme hook (the provider lives in ThemeProvider).

import { createContext, useContext } from "react"

export const THEME_KEY = "theme" // also read by index.html's script

export const ThemeContext = createContext(null)

// Saved theme, or dark if nothing (or something odd) is stored
export function readTheme() {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"
  } catch {
    return "dark" // storage blocked (private mode, policy)
  }
}

// Current theme and its toggle (must be inside ThemeProvider)
export function useTheme() {
  const value = useContext(ThemeContext)
  if (!value) throw new Error("useTheme needs a ThemeProvider")
  return value
}
