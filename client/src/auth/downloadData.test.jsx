// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for "Download my data" on the profile page (H1) —
//              the signed-in fetch, the saved file, errors, and a11y.

import { screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { exportFileName } from "../lib/download.js"
import { makeSession } from "../test/fakeAuth.js"
import { servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()

// jsdom has no object URLs and doesn't follow link clicks; record them
let saved
beforeEach(() => {
  saved = []
  URL.createObjectURL = vi.fn(() => "blob:export")
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
    function recordClick() {
      saved.push({ href: this.href, name: this.download })
    },
  )
})
afterEach(() => vi.restoreAllMocks())

// Open the profile page with GET /me/export answered by reply
async function openProfile(reply) {
  servePlayerApi()
  server.use(http.get(apiUrl("/me/export"), reply))
  const view = renderRoute("/profile", signedIn)
  await screen.findByRole("heading", { name: "Your data" })
  return view
}

describe("Download my data", () => {
  // The export is fetched with the caller's token and saved as a file
  it("fetches the export and saves it as dated JSON", async () => {
    let auth
    await openProfile(({ request }) => {
      auth = request.headers.get("Authorization")
      return HttpResponse.json({ format: "diagnosis-unknown-export" })
    })
    await user.click(screen.getByRole("button", { name: "Download my data" }))

    expect(
      await screen.findByText("Your data has been downloaded."),
    ).toBeVisible()
    expect(auth).toBe("Bearer test-token")
    expect(saved).toEqual([{ href: "blob:export", name: exportFileName() }])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:export")
  })

  // A refusal (e.g. too many downloads) shows the API's message
  it("shows the API's message when refused", async () => {
    await openProfile(() =>
      HttpResponse.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests, try again in 30 minutes",
          },
        },
        { status: 429 },
      ),
    )
    await user.click(screen.getByRole("button", { name: "Download my data" }))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "try again in 30 minutes",
    )
    expect(saved).toEqual([])
    expect(
      screen.getByRole("button", { name: "Download my data" }),
    ).toBeEnabled()
  })

  // The file name carries the UTC date
  it("names the file with the date", () => {
    expect(exportFileName(new Date("2026-11-28T23:30:00Z"))).toBe(
      "diagnosis-unknown-data-2026-11-28.json",
    )
  })

  // The panel has no automatic accessibility violations
  it("has no a11y violations", async () => {
    const { container } = await openProfile(() => HttpResponse.json({}))
    expect(await a11yViolations(container)).toEqual([])
  })
})
