// Author:      Wajid Ali Saleem Chaudhry
// Description: Centre panel from the mockup — the evidence collected
//              so far (locked cards until investigated) and the
//              symptoms noted.

import { useState } from "react"
import { PanelHeading } from "../components/PanelHeading.jsx"
import { evidenceDot } from "./icons.js"

// Card face: coloured dot + what kind of evidence it is
function EvidenceType({ kind, children }) {
  return (
    <p
      className="mb-2 flex items-center gap-2 font-mono text-[0.65rem]
        uppercase tracking-[0.12em] text-muted"
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${evidenceDot(kind)}`}
      />
      {children}
    </p>
  )
}

// An unlocked result, with the clinical detail behind a toggle
function EvidenceCard({ taken }) {
  const [showDetail, setShowDetail] = useState(false)
  const type = taken.kind === "consult" ? "Consultant" : taken.label

  return (
    <li
      className="rounded-xl border border-line bg-panel p-4 transition
        hover:-translate-y-0.5 hover:border-accent/50"
    >
      <EvidenceType kind={taken.kind}>{type}</EvidenceType>
      <h3 className="mb-1 text-sm font-semibold">{taken.resultTitle}</h3>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">
        {showDetail ? taken.resultMedicalDetail : taken.resultBody}
      </p>
      {taken.resultMedicalDetail && (
        <button
          type="button"
          aria-expanded={showDetail}
          onClick={() => setShowDetail((shown) => !shown)}
          className="mt-3 w-full border-t border-line pt-2 text-left
            font-mono text-xs text-accent hover:opacity-75"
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
    <li
      className="relative rounded-xl border border-dashed border-line
        bg-panel/60 p-4"
    >
      <span
        aria-hidden="true"
        className="absolute right-3 top-3 text-base opacity-70"
      >
        🔒
      </span>
      <EvidenceType kind={action.kind}>{action.label}</EvidenceType>
      <h3 className="mb-1 text-sm font-semibold text-muted">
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
      <section aria-labelledby="evidence-heading">
        <PanelHeading id="evidence-heading" trailing>
          Evidence collected ({unlocked.length})
        </PanelHeading>
        <ul
          className="grid gap-3
            grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]"
        >
          {unlocked.map((item) => (
            <EvidenceCard key={item.id} taken={item} />
          ))}
          {locked.map((item) => (
            <LockedCard key={item.id} action={item} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="symptoms-heading">
        <PanelHeading id="symptoms-heading" trailing>
          Symptoms noted ({session.symptoms.length})
        </PanelHeading>
        {session.symptoms.length === 0 ? (
          <p className="text-sm text-muted">No symptoms recorded yet.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {session.symptoms.map((symptom) => (
              <li
                key={symptom.name}
                className={`rounded-md border px-3 py-1 text-sm ${
                  symptom.isKeySymptom
                    ? "border-accent-2 text-accent-2"
                    : "border-line text-ink"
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
