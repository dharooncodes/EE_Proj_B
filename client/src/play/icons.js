// Author:      Wajid Ali Saleem Chaudhry
// Description: Emoji icons from the play mockup, picked from what an
//              action or patient is (cases carry no icon field yet).

// Label keyword -> icon, first match wins
const ACTION_ICONS = [
  [/blood|lab/i, "🩸"],
  [/drug|medic|prescri|chart/i, "💊"],
  [/ecg|heart|cardi/i, "🫀"],
  [/interview|talk|ask|history/i, "🗣️"],
  [/gp|notes|record|letter/i, "📋"],
  [/x-?ray|scan|ct|mri|ultrasound|imaging/i, "🩻"],
  [/urine|swab|culture/i, "🧪"],
  [/consult|senior|doctor/i, "🩺"],
]

// Icon for an action label
export function actionIcon(label) {
  return ACTION_ICONS.find(([pattern]) => pattern.test(label))?.[1] ?? "🔬"
}

// Avatar for the patient file from age and sex
export function patientAvatar(age, sex) {
  const female = /^f/i.test(sex ?? "")
  if (age < 13) return "🧒"
  if (age >= 65) return female ? "👵" : "👴"
  return female ? "👩" : "👨"
}

// Colour of an evidence card's dot (decorative), by action kind
export const evidenceDot = (kind) =>
  kind === "consult" ? "bg-warn" : "bg-accent"
