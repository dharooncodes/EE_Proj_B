// Author:      Wajid Ali Saleem Chaudhry
// Description: Centre panel — Data (investigations and results),
//              Clues (symptoms found so far) and Hypothesis (notes).

import { Tabs } from "../components/Tabs.jsx"
import { Evidence } from "./Evidence.jsx"
import { NotesPanel } from "./NotesPanel.jsx"

// Known symptoms, key ones flagged
function Clues({ symptoms }) {
  if (symptoms.length === 0) {
    return <p className="text-sm text-muted">No symptoms recorded yet.</p>
  }
  return (
    <ul className="space-y-2">
      {symptoms.map((symptom) => (
        <li
          key={symptom.name}
          className="flex items-center justify-between rounded border
            border-line bg-field p-3 text-sm"
        >
          <span>{symptom.name}</span>
          {symptom.isKeySymptom && (
            <span
              className="text-xs font-semibold uppercase tracking-wider
                text-accent-2"
            >
              Key symptom
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

// The three workspace tabs
export function CaseWorkspace({ briefing, session, playable, action }) {
  return (
    <section aria-label="Case workspace">
      <Tabs
        label="Case workspace"
        tabs={[
          {
            id: "data",
            label: "Data",
            content: (
              <Evidence
                menu={briefing.actions}
                session={session}
                playable={playable}
                busy={action.isPending}
                onTake={action.take}
              />
            ),
          },
          {
            id: "clues",
            label: `Clues (${session.symptoms.length})`,
            content: <Clues symptoms={session.symptoms} />,
          },
          {
            id: "hypothesis",
            label: `Hypothesis (${session.notes.length})`,
            content: <NotesPanel session={session} />,
          },
        ]}
      />
    </section>
  )
}
