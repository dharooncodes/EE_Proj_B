// Author:      Wajid Ali Saleem Chaudhry
// Description: Smoke test of the main player journey in a real browser:
//              sign in, open a case, investigate, diagnose, see the
//              score and the updated stats. Runs against BASE_URL.

import { expect, test } from "@playwright/test"

// --- Settings ---

// Local seed player by default; staging passes its smoke player
const EMAIL = process.env.SMOKE_EMAIL ?? "player@example.com"
const PASSWORD = process.env.SMOKE_PASSWORD ?? "diagnosis-local"

// Seed case 1 and its correct answer (supabase/seed.sql)
const DISCIPLINE = "Internal Medicine"
const CASE_TITLE = "The Man Who Couldn't Stop Coughing"
const ACTION = "Check drug chart"
const ANSWER = "Adverse Drug Reaction"
const CONFIDENCE = "Reasonably confident"

// --- Helpers ---

// Choice chips hide the radio input visually, so click its label as a
// user would; the radio is still found by its accessible name
async function choose(page, name) {
  const radio = page.getByRole("radio", { name, exact: true })
  await page.locator("label", { has: radio }).click()
  await expect(radio).toBeChecked()
}

// Open the Cases page and return the Score value in its stats strip
async function scoreOnCasesPage(page) {
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name: "Cases" })
    .click()
  await expect(
    page.getByRole("heading", { name: "Clinical Disciplines" }),
  ).toBeVisible()
  return page.locator("dt", { hasText: /^Score$/ }).locator("+ dd")
}

// --- Journey ---

test("player signs in, solves a case and sees the score", async ({ page }) => {
  await test.step("sign in", async () => {
    await page.goto("/?auth=login")
    await page.getByLabel("Email").fill(EMAIL)
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
    await expect(
      page.getByRole("button", { name: "Account menu" }),
    ).toBeVisible()
  })

  const score = await scoreOnCasesPage(page)
  await expect(score).toHaveText(/^\d+$/)
  const before = Number(await score.innerText())

  await test.step("open the case", async () => {
    await page.getByRole("link", { name: new RegExp(DISCIPLINE) }).click()
    const start = page.getByRole("button", {
      name: `Start case: ${CASE_TITLE}`,
    })
    await expect(
      start,
      "No fresh attempt for this player: reset the database " +
        "(npx supabase db reset) or run reset-smoke-player.sql",
    ).toBeVisible()
    await start.click()
    await expect(
      page.getByRole("heading", { level: 1, name: CASE_TITLE }),
    ).toBeVisible()
  })

  await test.step("investigate once", async () => {
    await page.getByRole("button", { name: new RegExp(`^${ACTION}`) }).click()
    await expect(
      page.getByRole("region", { name: "Evidence collected (1)" }),
    ).toBeVisible()
  })

  let scored = 0
  await test.step("diagnose and see the result", async () => {
    await choose(page, ANSWER)
    await choose(page, CONFIDENCE)
    await page.getByRole("button", { name: /^Submit accusation/ }).click()
    await page
      .getByRole("dialog", { name: "Submit diagnosis?" })
      .getByRole("button", { name: "Submit", exact: true })
      .click()

    const result = page.getByRole("region", { name: "Correct diagnosis" })
    await expect(result).toBeVisible()
    const text = await result.getByText(/You scored \d+ points/).innerText()
    scored = Number(text.match(/\d+/)[0])
    expect(scored).toBeGreaterThan(0)
  })

  await test.step("stats include the new score", async () => {
    // The strip may show the cached total first, then the refetched one
    const after = await scoreOnCasesPage(page)
    await expect(after).toHaveText(String(before + scored))
  })
})
