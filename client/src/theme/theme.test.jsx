// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the theme — dark default, toggling, saving,
//              and that every token pair passes WCAG AA in both modes.

import { readFileSync } from "node:fs"
import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it } from "vitest"
import { renderRoute } from "../test/render.jsx"
import { readTheme } from "./theme.js"

describe("theme toggle", () => {
  // Dark is the default
  it("starts dark", () => {
    renderRoute("/")
    expect(document.documentElement).not.toHaveClass("light")
    screen.getByRole("button", { name: "Switch to light mode" })
  })

  // Toggling switches the class and remembers the choice
  it("toggles and saves", async () => {
    renderRoute("/")
    await userEvent.click(
      screen.getByRole("button", { name: "Switch to light mode" }),
    )
    expect(document.documentElement).toHaveClass("light")
    expect(localStorage.getItem("theme")).toBe("light")

    await userEvent.click(
      screen.getByRole("button", { name: "Switch to dark mode" }),
    )
    expect(document.documentElement).not.toHaveClass("light")
    expect(localStorage.getItem("theme")).toBe("dark")
  })

  // A saved light choice is restored; junk falls back to dark
  it("reads the saved theme", () => {
    localStorage.setItem("theme", "light")
    expect(readTheme()).toBe("light")
    localStorage.setItem("theme", "purple")
    expect(readTheme()).toBe("dark")
  })
})

// --- Contrast of the colour tokens (WCAG 2.x formula) ---

// Vitest stubs CSS imports (even ?raw), so read the file itself;
// tests run from the client folder
const css = readFileSync("src/index.css", "utf8")

// The --name: #hex tokens declared in one CSS rule
function tokens(selector) {
  const start = css.indexOf(`${selector} {`)
  const block = css.slice(start, css.indexOf("}", start))
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [
      m[1],
      m[2],
    ]),
  )
}

// Relative luminance of #rrggbb
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Contrast ratio between two colours (1 to 21)
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Every text colour on every surface it is used on
const PAIRS = [
  ...[
    "ink",
    "ink-2",
    "muted",
    "accent",
    "accent-hover",
    "accent-2-ink",
    "danger",
  ].flatMap((text) => ["page", "panel", "field"].map((bg) => [text, bg])),
  ["on-accent", "accent"],
  ["on-accent", "accent-hover"],
]

// Control edges, focus ring and selected-card borders (1.4.11)
const UI_PAIRS = ["control-line", "ring", "accent-2-ink"].flatMap((edge) =>
  ["page", "panel", "field"].map((bg) => [edge, bg]),
)

describe.each([":root", ":root.light"])("%s contrast", (selector) => {
  const theme = tokens(selector)

  it.each(PAIRS)("%s on %s is at least 4.5:1", (text, bg) => {
    expect(contrast(theme[text], theme[bg])).toBeGreaterThanOrEqual(4.5)
  })

  it.each(UI_PAIRS)("%s against %s is at least 3:1", (edge, bg) => {
    expect(contrast(theme[edge], theme[bg])).toBeGreaterThanOrEqual(3)
  })
})
