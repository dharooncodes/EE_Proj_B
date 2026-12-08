// Author:      Wajid Ali Saleem Chaudhry
// Description: WCAG 2.2 AA checks in a real browser, in both themes
//              (compliance M3): axe with colour contrast and target
//              size, no sideways scrolling at 320 px, focus never
//              hidden behind a sticky bar, and a title on every page.
//              Signed-in pages need the local seed accounts, so only
//              the signed-out pages run against BASE_URL.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import AxeBuilder from "@axe-core/playwright"
import { expect, test } from "@playwright/test"
import { totp } from "./totp.js"

// --- Settings ---

const PASSWORD = "diagnosis-local"
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]
const DESKTOP = { width: 1280, height: 720 }
// 320 CSS px is also a 1280 px window zoomed to 400% (1.4.10)
const NARROW = { width: 320, height: 640 }
const MAX_TABS = 80
// The key the run enrolled the seed admin with, kept for the next run
const AUTH_DIR = new URL("./.auth/", import.meta.url)
// Seed accounts that must use two-step sign-in (M4, H20)
const TWO_STEP = ["admin", "orgadmin"]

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

// Two-step sign-in for staff accounts (M4): set up an authenticator the
// first time, enter its code after that. Both screens are checked.
async function secondStep(page, account) {
  const keyFile = new URL(`${account}-totp`, AUTH_DIR)
  const field = page.getByLabel(/6-digit code/)
  await expect(field).toBeVisible()
  const shown = page.getByTestId("totp-secret")
  const settingUp = await shown.isVisible()
  let secret
  if (settingUp) {
    secret = (await shown.textContent()).replace(/\s/g, "")
    await expect(
      page.getByRole("img", { name: /QR code/ }),
    ).not.toHaveJSProperty("naturalWidth", 0)
  } else {
    expect(
      existsSync(keyFile),
      `${account} has an authenticator this run didn't make: run ` +
        "reset-admin-mfa.sql",
    ).toBe(true)
    secret = readFileSync(keyFile, "utf8").trim()
  }
  expect.soft(await violations(page), "second step axe").toEqual([])
  await page.setViewportSize(NARROW)
  expect.soft(await overflow(page), "second step reflow").toBeLessThanOrEqual(0)
  await page.setViewportSize(DESKTOP)

  await field.fill(totp(secret))
  await page
    .getByRole("button", { name: /^(Verify code|Turn on two-step)/ })
    .click()
  await expect(field).toHaveCount(0)
  if (settingUp) {
    mkdirSync(AUTH_DIR, { recursive: true })
    writeFileSync(keyFile, secret)
  }
}

// Sign in through the form and return the saved browser storage
async function signIn(browser, baseURL, account) {
  const context = await browser.newContext({ baseURL })
  const page = await context.newPage()
  await page.goto("/?auth=login")
  await page.getByLabel("Email").fill(`${account}@example.com`)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  if (TWO_STEP.includes(account)) await secondStep(page, account)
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

// Seed accounts exist only locally; signed-out pages run anywhere
const NO_SEED = Boolean(process.env.BASE_URL)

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
      test.skip(NO_SEED, "needs the local seed accounts")
      const state = await signIn(browser, baseURL, account)
      const titles = await auditAll(browser, baseURL, theme, screens, state)
      // Each screen is told apart by its tab title (2.4.2)
      expect
        .soft(new Set(titles.values()).size, [...titles.values()].join(" | "))
        .toBe(titles.size)
    })
  }
}
