// Author:      Wajid Ali Saleem Chaudhry
// Description: WCAG 2.2 AA checks in a real browser, in both themes
//              (compliance M3): axe with colour contrast and target
//              size, no sideways scrolling at 320 px, focus never
//              hidden behind a sticky bar, and a title on every page.
//              Local seed accounts only; skipped against BASE_URL.

import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"

// --- Settings ---

const PASSWORD = "diagnosis-local"
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]
const DESKTOP = { width: 1280, height: 720 }
// 320 CSS px is also a 1280 px window zoomed to 400% (1.4.10)
const NARROW = { width: 320, height: 640 }
const MAX_TABS = 80

// --- Pages ---

// open() gets a fresh page to the screen; the default just visits path
const visit = (path) => ({ name: path, open: (page) => page.goto(path) })

// The first case this author owns, in the editor or its preview
const ownCase = (name, suffix = "") => ({
  name,
  open: async (page) => {
    await page.goto("/author")
    const link = page.locator(
      'main a[href^="/author/cases/"]:not([href$="new"])',
    )
    const href = await link.first().getAttribute("href")
    await page.goto(`${href}${suffix}`)
  },
})

// A case's play screen, starting an attempt only if there is none
const playScreen = {
  name: "/play",
  open: async (page) => {
    await page.goto("/disciplines/internal-medicine")
    await page
      .getByRole("button", { name: /^(Start case|Resume|Try again)/ })
      .first()
      .click()
    await page.waitForURL(/\/play\//)
  },
}

const SIGNED_OUT = [
  "/",
  "/about",
  "/legal/privacy",
  "/legal/terms",
  "/legal/cookies",
  "/legal/dpa",
  "/legal/accessibility",
  "/reset-password",
  "/no-such-page",
  "/?auth=login",
  "/?auth=register",
  "/?auth=forgot",
].map(visit)

const ROLES = {
  student: [
    ...[
      "/disciplines",
      "/disciplines/internal-medicine",
      "/history",
      "/leaderboard",
      "/profile",
      "/settings",
    ].map(visit),
    playScreen,
  ],
  author: [
    visit("/author"),
    visit("/author/cases/new"),
    ownCase("editor"),
    ownCase("preview", "/preview"),
  ],
  orgadmin: ["/review", "/org"].map(visit),
  admin: ["/admin"].map(visit),
}

// --- Helpers ---

// Wait for the page's data, so checks see the finished screen
async function settle(page) {
  // The CAPTCHA widget can keep the network busy for good
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {})
  await expect(page.getByRole("heading").first()).toBeVisible()
  await expect(page.getByText(/^Loading/)).toHaveCount(0)
}

// axe findings as "rule: element, element" strings
async function violations(page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  return results.violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  )
}

// How far the page scrolls sideways, in px
const overflow = (page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  )

// The focused element if something else covers all of it (2.4.11),
// else null. A chip's hidden radio is judged by its label.
const hiddenFocus = (page) =>
  page.evaluate(() => {
    let el = document.activeElement
    if (!el || el === document.body) return null
    if (el.getBoundingClientRect().width <= 1) el = el.closest("label") ?? el
    const box = el.getBoundingClientRect()
    const points = [
      [0.5, 0.5],
      [0.05, 0.1],
      [0.95, 0.1],
      [0.05, 0.9],
      [0.95, 0.9],
    ]
    const seen = points.some(([fx, fy]) => {
      const hit = document.elementFromPoint(
        box.left + box.width * fx,
        box.top + box.height * fy,
      )
      return hit && (el.contains(hit) || hit.contains(el))
    })
    if (seen) return null
    const text = (el.textContent || el.getAttribute("aria-label") || "")
      .trim()
      .slice(0, 40)
    return `${el.tagName.toLowerCase()} "${text}"`
  })

// Tab through the page and back again: scrolling up is what puts
// focus under a sticky top bar
async function obscuredStops(page) {
  const found = new Set()
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < MAX_TABS; i += 1) {
      await page.keyboard.press(key)
      const hidden = await hiddenFocus(page)
      if (hidden) found.add(`${key}: ${hidden}`)
    }
  }
  return [...found]
}

// Every check on one screen; soft, so one run lists every problem
async function audit(page, { name, open }, titles) {
  await test.step(name, async () => {
    await page.setViewportSize(DESKTOP)
    await open(page)
    await settle(page)
    const title = await page.title()
    expect.soft(title, `${name} title`).not.toBe("Diagnosis Unknown")
    titles.set(name, title)
    expect.soft(await violations(page), `${name} axe`).toEqual([])
    expect.soft(await obscuredStops(page), `${name} focus`).toEqual([])

    await page.setViewportSize(NARROW)
    await page.reload()
    await settle(page)
    expect.soft(await overflow(page), `${name} reflow`).toBeLessThanOrEqual(0)
    expect.soft(await violations(page), `${name} axe 320px`).toEqual([])
    expect.soft(await obscuredStops(page), `${name} focus 320px`).toEqual([])
  })
}

// Sign in through the form and return the saved browser storage
async function signIn(browser, baseURL, account) {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.goto("/?auth=login")
  await page.getByLabel("Email").fill(`${account}@example.com`)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await expect(page.getByRole("button", { name: "Account menu" })).toBeVisible()
  const state = await context.storageState()
  await context.close()
  return state
}

// Audit a list of screens in one theme
async function auditAll(browser, baseURL, theme, screens, storageState) {
  const context = await browser.newContext({
    baseURL,
    storageState,
    // Stops transitions, so colours are final when measured
    reducedMotion: "reduce",
  })
  await context.addInitScript(
    (value) => localStorage.setItem("theme", value),
    theme,
  )
  const titles = new Map()
  for (const screen of screens) {
    // A new tab each time, so no dialog or scroll position carries over
    const page = await context.newPage()
    await audit(page, screen, titles)
    await page.close()
  }
  await context.close()
  return titles
}

// --- Tests ---

test.skip(Boolean(process.env.BASE_URL), "needs the local seed accounts")
test.setTimeout(300_000)

for (const theme of ["dark", "light"]) {
  test(`signed-out pages meet WCAG AA (${theme})`, async ({
    browser,
    baseURL,
  }) => {
    await auditAll(browser, baseURL, theme, SIGNED_OUT)
  })

  for (const [account, screens] of Object.entries(ROLES)) {
    test(`${account} pages meet WCAG AA (${theme})`, async ({
      browser,
      baseURL,
    }) => {
      const state = await signIn(browser, baseURL, account)
      const titles = await auditAll(browser, baseURL, theme, screens, state)
      // Each screen is told apart by its tab title (2.4.2)
      expect
        .soft(new Set(titles.values()).size, [...titles.values()].join(" | "))
        .toBe(titles.size)
    })
  }
}
