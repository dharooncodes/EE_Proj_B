// Author:      Wajid Ali Saleem Chaudhry
// Description: Centre panel — the evidence collected so far (locked
//              cards until investigated) and the symptoms noted.

import { useState } from "react"
import { PanelHeading } from "../components/PanelHeading.jsx"

const SECTION = "rounded-2xl border border-line bg-panel p-5 sm:p-6"

// Card face: what kind of evidence it is, in mono caps
function EvidenceType({ locked = false, children }) {
  return (
    <p
      className={`font-mono text-xs uppercase tracking-wider ${
        locked ? "text-muted" : "text-accent"
      }`}
    >
      {children}
    </p>
  )
}

// An unlocked result, with the clinical detail behind a toggle
function EvidenceCard({ taken }) {
  const [showDetail, setShowDetail] = useState(false)
  const type = taken.kind === "consult" ? "Consultant" : taken.label

  return (
    <li className="border-t-[3px] border-accent pt-3.5">
      <EvidenceType>{type}</EvidenceType>
      <h3 className="my-1.5 font-serif text-xl font-bold leading-snug">
        {taken.resultTitle}
      </h3>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">
        {showDetail ? taken.resultMedicalDetail : taken.resultBody}
      </p>
      {taken.resultMedicalDetail && (
        <button
          type="button"
          aria-expanded={showDetail}
          onClick={() => setShowDetail((shown) => !shown)}
          className="mt-2.5 inline-flex min-h-6 items-center font-mono text-xs
            text-accent hover:text-accent-hover"
        >
          {showDetail ? "− show plain summary" : "+ show medical detail"}
        </button>
      )}
    </li>
  )
}

// Placeholder for an investigation not yet done
function LockedCard({ action }) {
  return (
    <li className="border-t-[3px] border-dashed border-line-strong pt-3.5">
      <EvidenceType locked>{action.label}</EvidenceType>
      <h3 className="my-1.5 font-serif text-xl font-bold text-muted">
        Not yet reviewed
      </h3>
      <p className="text-sm text-muted">Investigate to unlock this evidence.</p>
    </li>
  )
}

// Evidence grid (results first, then locked), then symptoms
export function EvidenceBoard({ briefing, session }) {
  const taken = new Map(session.actions.map((a) => [a.id, a]))
  const investigations = briefing.actions.filter(
    (a) => a.kind === "investigation",
  )
  const unlocked = session.actions // in the order they were taken
  const locked = investigations.filter((a) => !taken.has(a.id))

  return (
    <div className="space-y-6">
      <section aria-labelledby="evidence-heading" className={SECTION}>
        <PanelHeading id="evidence-heading">
          Evidence collected ({unlocked.length})
        </PanelHeading>
        <ul
          className="grid gap-x-5 gap-y-6
            grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]"
        >
          {unlocked.map((item) => (
            <EvidenceCard key={item.id} taken={item} />
          ))}
          {locked.map((item) => (
            <LockedCard key={item.id} action={item} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="symptoms-heading" className={SECTION}>
        <PanelHeading id="symptoms-heading">
          Symptoms noted ({session.symptoms.length})
        </PanelHeading>
        {session.symptoms.length === 0 ? (
          <p className="text-sm text-muted">No symptoms recorded yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {session.symptoms.map((symptom) => (
              <li
                key={symptom.name}
                className={`rounded-full border bg-field px-3 py-1 text-sm ${
                  symptom.isKeySymptom
                    ? "border-accent font-bold"
                    : "border-line-strong"
                }`}
              >
                {symptom.name}
                {symptom.isKeySymptom && (
                  <span className="sr-only"> (key symptom)</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
