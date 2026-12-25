// Author:      Wajid Ali Saleem Chaudhry
// Description: Audit rows in words for the command centre (H3): what
//              happened and its details, from names and counts only.

import { STATUS_LABELS } from "../author/editorShared.js"
import { counted } from "../lib/plural.js"
import { periodText } from "../lib/retention.js"
import { ROLE_LABELS } from "../lib/roles.js"

// Row counts of one changed list, e.g. "history +1 ~2 −1"
const sectionText = (name, { added, changed, removed }) =>
  [
    name,
    added && `+${added}`,
    changed && `~${changed}`,
    removed && `−${removed}`,
  ]
    .filter(Boolean)
    .join(" ")

// A status or role by its label, falling back to the raw value
const statusLabel = (status) => STATUS_LABELS[status] ?? status
const roleLabel = (role) => ROLE_LABELS[role] ?? role

// An idle period from a summary; null means no override
const retentionText = (days) =>
  days === null ? "the platform default" : periodText(days)

// What happened, in words, and any details (names and counts only)
export function describe({ action, summary }) {
  switch (action) {
    case "case.create":
      return ["Created a case", ""]
    case "case.save": {
      const parts = []
      if (summary.fields?.length) {
        parts.push(`Fields: ${summary.fields.join(", ")}`)
      }
      for (const [name, counts] of Object.entries(summary.sections ?? {})) {
        parts.push(sectionText(name, counts))
      }
      return [
        `Saved a case (version ${summary.version})`,
        parts.join(" · ") || "No changes",
      ]
    }
    case "case.delete":
      return ["Deleted a draft case", ""]
    case "case.status_change":
      return [
        `Moved a case from ${statusLabel(summary.from)} to ` +
          statusLabel(summary.to),
        summary.attestedNoPhi ? "Confirmed no patient information" : "",
      ]
    case "case.public_consent":
      return [
        "Approved a case for the public library",
        `Version ${summary.version}`,
      ]
    case "case.clinical_review":
      return [
        "Recorded a clinical review",
        `Version ${summary.version}` +
          (summary.fields?.length
            ? `, fields: ${summary.fields.join(", ")}`
            : ", same reviewer and date"),
      ]
    case "case_report.resolve":
      return ["Resolved a case report", ""]
    case "case_report.reopen":
      return ["Reopened a case report", ""]
    case "mfa.reset":
      return [
        "Reset two-step sign-in",
        `${counted(summary.factors, "authenticator")} removed, ` +
          `${counted(summary.sessions, "session")} ended`,
      ]
    case "org.create":
      return [`Provisioned ${summary.name}`, ""]
    case "org.rotate_code":
      return ["Rotated the join code", ""]
    case "org.leaderboard_change":
      return [`Turned the class leaderboard ${summary.to ? "on" : "off"}`, ""]
    case "org.retention_change":
      return [
        "Changed the idle-account deletion period",
        `From ${retentionText(summary.from)} to ` + retentionText(summary.to),
      ]
    case "org.delete":
      return [
        `Deleted ${summary.name}`,
        `${counted(summary.members, "member")}, ` +
          `${counted(summary.cases, "case")}, ` +
          `${counted(summary.attemptsOnCases, "attempt")} on them`,
      ]
    case "org.export":
      return [
        "Exported a university's data",
        `${counted(summary.members, "member")}, ` +
          `${counted(summary.cases, "case")}, ` +
          `${counted(summary.attempts, "attempt")}`,
      ]
    case "user.export":
      return ["Exported their own data", ""]
    case "member.role_change":
      return [
        `Changed a role from ${roleLabel(summary.fromRole)} to ` +
          roleLabel(summary.toRole),
        summary.reason,
      ]
    case "retention.run": {
      // Older rows have no stoppedEarly, delete or clean-up failures
      const { warnFailed = 0, deleteFailed = 0, cleanupFailed = 0 } = summary
      const failed = warnFailed + deleteFailed + cleanupFailed
      const title = summary.stoppedEarly
        ? "Retention run stopped early"
        : failed
          ? "Retention run with failures"
          : "Retention run"
      return [
        title,
        `${summary.warned} warned, ${summary.deleted} deleted, ` +
          `${summary.orphansPurged} abandoned sign-ups, ` +
          `${summary.auditTrimmed} old audit rows removed` +
          (failed
            ? ` · Failed: ${counted(warnFailed, "warning")}, ` +
              `${counted(deleteFailed, "deletion")}, ` +
              `${counted(cleanupFailed, "clean-up step")}`
            : ""),
      ]
    }
    default:
      return [action, ""]
  }
}
