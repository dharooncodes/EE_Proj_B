// Author:      Wajid Ali Saleem Chaudhry
// Description: Light/dark theme provider — dark by default, saved in
//              localStorage, applied as a class on <html>.

import { useEffect, useState } from "react"
import { THEME_KEY, ThemeContext, readTheme } from "./theme.js"

// Provide { theme, toggleTheme } and keep <html> in sync
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(readTheme)

  useEffect(() => {
    document.documentElement.classList.toggle("light", theme === "light")
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // Not saved; the choice still lasts for this visit
    }
  }, [theme])

  // Flip between light and dark
  const toggleTheme = () =>
    setTheme((current) => (current === "light" ? "dark" : "light"))

  return <ThemeContext value={{ theme, toggleTheme }}>{children}</ThemeContext>
}
