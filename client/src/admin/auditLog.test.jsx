// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests for the audit log in the command centre (H3) —
//              readable rows, filters and paging sent to the API, the
//              empty and error states, and a11y.

import { screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { describe, expect, it } from "vitest"
import { makeSession } from "../test/fakeAuth.js"
import { profileAs, servePlayerApi } from "../test/fixtures.js"
import { a11yViolations, renderRoute } from "../test/render.jsx"
import { apiUrl, server } from "../test/server.js"
import { describe as describeEvent } from "./auditText.js"

const signedIn = { session: makeSession() }
const user = userEvent.setup()
const UNI = {
  id: "o1",
  name: "Northfield University",
  type: "university",
  joinCode: "NRTH-FD26",
  memberCount: 3,
  retentionIdleDays: null,
  effectiveIdleDays: 730,
}
const SAVE = {
  id: "e1",
  action: "case.save",
  targetType: "case",
  targetId: "c1",
  organization: { id: "o1", name: UNI.name },
  actor: { id: "u1", name: "Dr Writer" },
  summary: {
    fields: ["title", "patientAge"],
    sections: { history: { added: 1, changed: 0, removed: 2 } },
    version: 4,
  },
  occurredAt: "2026-11-28T10:00:00Z",
}
const RUN = {
  id: "e2",
  action: "retention.run",
  targetType: "retention",
  targetId: null,
  organization: null,
  actor: null,
  summary: {
    warned: 2,
    warnFailed: 0,
    deleted: 1,
    exempt: 0,
    orphansPurged: 3,
    authAuditTrimmed: 9,
    auditTrimmed: 5,
  },
  occurredAt: "2026-11-28T03:00:00Z",
}

// The command centre's API; GET /admin/audit answered by reply and
// every query string it got recorded
function serveAdmin(reply = () => ({ events: [SAVE, RUN], total: 2 })) {
  servePlayerApi({ profile: profileAs("admin", { id: "o0", name: "DU" }) })
  const queries = []
  server.use(
    http.get(apiUrl("/admin/stats"), () =>
      HttpResponse.json({
        organizations: 1,
        users: {},
        cases: {},
        sessionsInProgress: 0,
      }),
    ),
    http.get(apiUrl("/admin/orgs"), () => HttpResponse.json([UNI])),
    http.get(apiUrl("/admin/users"), () =>
      HttpResponse.json({ users: [], total: 0, page: 1, pageSize: 25 }),
    ),
    http.get(apiUrl("/admin/audit"), ({ request }) => {
      const params = new URL(request.url).searchParams
      queries.push(Object.fromEntries(params))
      const body = reply(params)
      if (body instanceof Response) return body
      return HttpResponse.json({
        page: Number(params.get("page")),
        pageSize: 50,
        ...body,
      })
    }),
  )
  return queries
}

// The audit panel once its rows have loaded
async function openLog() {
  renderRoute("/admin", signedIn)
  const heading = await screen.findByRole("heading", { name: "Audit log" })
  return heading.closest("section")
}

describe("Audit log", () => {
  // Saves name fields and counts; the job shows as System
  it("shows readable rows", async () => {
    serveAdmin()
    const panel = await openLog()
    await within(panel).findByText("Saved a case (version 4)")
    expect(
      within(panel).getByText("Fields: title, patientAge · history +1 −2"),
    ).toBeInTheDocument()
    expect(within(panel).getByText("Dr Writer")).toBeInTheDocument()
    expect(within(panel).getByText("System")).toBeInTheDocument()
    expect(within(panel).getByText("Page 1 of 1 · 2 events")).toBeVisible()
  })

  // Older rows have no failure counts; newer ones say what failed
  it("says when a retention run had failures", async () => {
    const summary = { ...RUN.summary, deleteFailed: 1, cleanupFailed: 0 }
    serveAdmin(() => ({
      events: [
        RUN,
        { ...RUN, id: "e3", summary },
        { ...RUN, id: "e4", summary: { ...RUN.summary, stoppedEarly: 1 } },
      ],
      total: 3,
    }))
    const panel = await openLog()
    await within(panel).findByText("Retention run with failures")
    expect(within(panel).getByText("Retention run")).toBeInTheDocument()
    expect(
      within(panel).getByText("Retention run stopped early"),
    ).toBeInTheDocument()
    expect(
      within(panel).getByText(
        /Failed: 0 warnings, 1 deletion, 0 clean-up steps$/,
      ),
    ).toBeInTheDocument()
  })

  // Filters go to the API and start again from page 1
  it("filters by group and org", async () => {
    const queries = serveAdmin(() => ({ events: [SAVE], total: 120 }))
    const panel = await openLog()
    await within(panel).findByText("Page 1 of 3 · 120 events")
    await user.click(within(panel).getByRole("button", { name: "Next" }))
    await within(panel).findByText("Page 2 of 3 · 120 events")
    await user.selectOptions(within(panel).getByLabelText("Action"), "case")
    await user.selectOptions(within(panel).getByLabelText("Organisation"), "o1")
    await within(panel).findByText("Page 1 of 3 · 120 events")
    expect(queries.at(-1)).toEqual({ page: "1", group: "case", org: "o1" })
    expect(queries).toContainEqual({ page: "2" })
  })

  // No rows: a plain message
  it("says when nothing matches", async () => {
    serveAdmin(() => ({ events: [], total: 0 }))
    const panel = await openLog()
    expect(
      await within(panel).findByText("Nothing recorded for these filters."),
    ).toBeInTheDocument()
  })

  // A failed load offers a retry (a 4xx, so no automatic retries)
  it("shows a load error", async () => {
    serveAdmin(() =>
      HttpResponse.json(
        { error: { code: "FORBIDDEN", message: "x" } },
        { status: 403 },
      ),
    )
    const panel = await openLog()
    expect(
      await within(panel).findByText("Could not load the audit log."),
    ).toBeInTheDocument()
  })

  // No accessibility violations in the loaded panel
  it("has no a11y violations", async () => {
    serveAdmin()
    const panel = await openLog()
    await within(panel).findByText("Saved a case (version 4)")
    expect(await a11yViolations(panel)).toEqual([])
  })
})

describe("describe", () => {
  // Every action reads as words, with details where useful
  it.each([
    [{ action: "case.create", summary: {} }, "Created a case", ""],
    [{ action: "case.delete", summary: {} }, "Deleted a draft case", ""],
    [
      {
        action: "case.save",
        summary: { fields: [], sections: {}, version: 2 },
      },
      "Saved a case (version 2)",
      "No changes",
    ],
    [
      {
        action: "case.status_change",
        summary: { from: "draft", to: "in_review", attestedNoPhi: true },
      },
      "Moved a case from Draft to In review",
      "Confirmed no patient information",
    ],
    [
      {
        action: "case.status_change",
        summary: { from: "in_review", to: "draft", attestedNoPhi: false },
      },
      "Moved a case from In review to Draft",
      "",
    ],
    [
      { action: "case.public_consent", summary: { version: 3 } },
      "Approved a case for the public library",
      "Version 3",
    ],
    [
      {
        action: "case.clinical_review",
        summary: { fields: ["clinicalReviewedOn"], version: 2 },
      },
      "Recorded a clinical review",
      "Version 2, fields: clinicalReviewedOn",
    ],
    [
      { action: "case.clinical_review", summary: { fields: [], version: 3 } },
      "Recorded a clinical review",
      "Version 3, same reviewer and date",
    ],
    [{ action: "org.create", summary: { name: "Uni" } }, "Provisioned Uni", ""],
    [{ action: "org.rotate_code", summary: {} }, "Rotated the join code", ""],
    [
      {
        action: "org.export",
        summary: { members: 1, cases: 2, attempts: 3 },
      },
      "Exported a university's data",
      "1 member, 2 cases, 3 attempts",
    ],
    [{ action: "user.export", summary: {} }, "Exported their own data", ""],
    [
      { action: "org.retention_change", summary: { from: null, to: 1095 } },
      "Changed the idle-account deletion period",
      "From the platform default to 3 years",
    ],
    [
      {
        action: "org.delete",
        summary: { name: "Uni", members: 1, cases: 2, attemptsOnCases: 0 },
      },
      "Deleted Uni",
      "1 member, 2 cases, 0 attempts on them",
    ],
    [
      {
        action: "member.role_change",
        summary: { fromRole: "player", toRole: "author", reason: "promote" },
      },
      "Changed a role from Player to Author",
      "promote",
    ],
    [
      RUN,
      "Retention run",
      "2 warned, 1 deleted, 3 abandoned sign-ups, 5 old audit rows removed",
    ],
    [{ action: "x.unknown", summary: {} }, "x.unknown", ""],
  ])("describes %o", (event, what, details) => {
    expect(describeEvent(event)).toEqual([what, details])
  })
})
