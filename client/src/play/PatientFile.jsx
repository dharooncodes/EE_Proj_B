// Author:      Wajid Ali Saleem Chaudhry
// Description: Right panel — the patient file (name, vitals, history),
//              the story so far and the player's notes.

import { PanelHeading } from "../components/PanelHeading.jsx"
import { NotesPanel } from "./NotesPanel.jsx"

// Patient card, history, timeline and (when playing) notes
export function PatientFile({ briefing, session, withNotes = true }) {
  const detail = [
    briefing.patientAge,
    briefing.patientSex,
    briefing.patientOccupation,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <div className="space-y-6">
      <section aria-labelledby="patient-heading">
        <PanelHeading id="patient-heading" ruled>
          Patient file
        </PanelHeading>
        <p className="font-serif text-2xl font-black leading-tight">
          {briefing.patientName}
        </p>
        <p className="mt-1 text-sm text-muted">{detail}</p>
        {briefing.vitals.length > 0 && (
          <dl className="mt-4 grid grid-cols-2 gap-2.5">
            {briefing.vitals.map((vital) => (
              <div
                key={vital.label}
                className="rounded-xl border border-line bg-field p-3"
              >
                <dt
                  className="text-[0.7rem] font-extrabold uppercase
                    tracking-widest text-muted"
                >
                  {vital.label}
                  {vital.unit && ` (${vital.unit})`}
                </dt>
                <dd className="font-serif text-2xl font-black">
                  {vital.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section aria-labelledby="history-heading">
        <PanelHeading id="history-heading" ruled>
          Patient history
        </PanelHeading>
        <dl className="space-y-3.5 text-sm">
          {briefing.history.map((item) => (
            <div key={item.section}>
              <dt className="mb-1 font-bold">{item.section}</dt>
              <dd className="whitespace-pre-wrap leading-relaxed text-ink-2">
                {item.body}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {briefing.timeline.length > 0 && (
        <section aria-labelledby="timeline-heading">
          <PanelHeading id="timeline-heading" ruled>
            Timeline
          </PanelHeading>
          <ol className="space-y-3 border-l-2 border-line-strong pl-4 text-sm">
            {briefing.timeline.map((event, i) => (
              <li key={i}>
                <p className="font-mono text-xs uppercase text-muted">
                  Day {event.storyDay}
                  {event.storyTime && ` · ${event.storyTime}`} ·{" "}
                  <span className="text-ink-2">{event.source}</span>
                </p>
                <p className="whitespace-pre-wrap text-ink-2">{event.body}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {withNotes && (
        <section aria-labelledby="notes-heading">
          <PanelHeading id="notes-heading" ruled>
            Your notes ({session.notes.length})
          </PanelHeading>
          <NotesPanel session={session} />
        </section>
      )}
    </div>
  )
}
