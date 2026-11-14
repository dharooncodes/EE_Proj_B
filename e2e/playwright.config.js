// Author:      Wajid Ali Saleem Chaudhry
// Description: Playwright settings for the smoke test. Points at the
//              local preview server unless BASE_URL names another site
//              (staging after a deploy).

import { defineConfig, devices } from "@playwright/test"

// Another site under test means nothing to start locally
const LOCAL = !process.env.BASE_URL

// The API and the built client (npm run build first), each started
// unless already running; CI always starts its own
const localServers = [
  {
    command:
      "uv run --directory ../server --env-file .env uvicorn " +
      "app.main:build_app --factory --port 3000 --no-server-header " +
      "--proxy-headers --forwarded-allow-ips 127.0.0.1",
    url: "http://localhost:3000/health",
    reuseExistingServer: !process.env.CI,
  },
  {
    command: "npm run preview -w client -- --port 4173 --strictPort",
    cwd: "..",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
]

export default defineConfig({
  webServer: LOCAL ? localServers : undefined,
  testDir: ".",
  // One journey, run in order; parallel workers would share one player
  workers: 1,
  fullyParallel: false,
  // A flaky smoke test gets fixed, not retried into passing
  retries: 0,
  // Stops a stray test.only from silently skipping the rest in CI
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:4173",
    // Evidence for a failed run: what the page did and what it showed
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
})
