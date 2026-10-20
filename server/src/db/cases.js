// Author:      Wajid Ali Saleem Chaudhry
// Description: Read queries for playable cases. Every query filters by
//              the visibility rule (S7) and none of them selects
//              correct_category_id or unspent results (S8).

// SQL condition: case c is published, and either public or owned by
// the org in parameter orgParam. A player with no org passes null,
// which never equals an org id.
export const visibleCase = (orgParam) => `c.status = 'published'
  and (c.visibility = 'public' or c.organization_id = ${orgParam})`

const VISIBLE = visibleCase("$1")

// Columns a player may see in the case list
const SUMMARY_COLUMNS = `c.id, c.title, c.summary, c.category,
  c.difficulty, c.visibility, c.starting_moves as "startingMoves",
  c.hint_limit as "hintLimit"`

// Case library for a player in organizationId (null = public only)
export async function listVisibleCases(db, organizationId) {
  const { rows } = await db.query(
    `select ${SUMMARY_COLUMNS}
       from cases c
      where ${VISIBLE}
      order by c.title`,
    [organizationId],
  )
  return rows
}

// One visible case with its patient, or null if missing/hidden
export async function findVisibleCase(db, caseId, organizationId) {
  const { rows } = await db.query(
    `select ${SUMMARY_COLUMNS},
            c.patient_name as "patientName",
            c.patient_age as "patientAge",
            c.patient_sex as "patientSex",
            c.patient_occupation as "patientOccupation"
       from cases c
      where ${VISIBLE} and c.id = $2`,
    [organizationId, caseId],
  )
  return rows[0] ?? null
}

// What is shown before any move: history, vitals, story, the action
// menu (labels and costs only) and symptoms known from the start
export async function findCaseContent(db, caseId) {
  const [history, vitals, timeline, actions, symptoms] = await Promise.all([
    db.query(
      `select section, body from patient_history
        where case_id = $1 order by position`,
      [caseId],
    ),
    db.query(
      `select label, value, unit from vital_signs
        where case_id = $1 order by position`,
      [caseId],
    ),
    db.query(
      `select source, story_day as "storyDay",
              to_char(story_time, 'HH24:MI') as "storyTime", body
         from timeline_events
        where case_id = $1
        order by story_day, story_time nulls first, id`,
      [caseId],
    ),
    db.query(
      `select id, kind, label, cost from investigation_actions
        where case_id = $1 order by position`,
      [caseId],
    ),
    db.query(
      `select name, is_key_symptom as "isKeySymptom" from symptoms
        where case_id = $1 and revealed_by_action_id is null
        order by name`,
      [caseId],
    ),
  ])
  return {
    history: history.rows,
    vitals: vitals.rows,
    timeline: timeline.rows,
    actions: actions.rows,
    symptoms: symptoms.rows,
  }
}

// Answer options for the Decision Panel (shared by every case)
export async function listHypothesisCategories(db) {
  const { rows } = await db.query(
    `select id, slug, name from hypothesis_categories order by name`,
  )
  return rows
}
