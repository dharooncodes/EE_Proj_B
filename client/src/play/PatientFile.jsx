// Author:      Wajid Ali Saleem Chaudhry
// Description: Right panel from the mockup — the patient file (avatar,
//              vitals, history), the story so far and the player's notes.

import { PanelHeading } from "../components/PanelHeading.jsx"
import { NotesPanel } from "./NotesPanel.jsx"
import { patientAvatar } from "./icons.js"

const SOURCE_STYLE = {
  patient: "text-accent",
  nurse: "text-accent-2",
  doctor: "text-warn",
}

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
        <div className="rounded-xl border border-line bg-panel p-4 text-center">
          <span
            aria-hidden="true"
            className="mx-auto mb-2 flex h-12 w-12 items-center justify-center
              rounded-full border-2 border-line bg-field text-2xl"
          >
            {patientAvatar(briefing.patientAge, briefing.patientSex)}
          </span>
          <p className="font-serif text-lg">{briefing.patientName}</p>
          <p className="mb-3 text-xs text-muted">{detail}</p>
          {briefing.vitals.length > 0 && (
            <dl className="grid grid-cols-2 gap-1.5">
              {briefing.vitals.map((vital) => (
                <div
                  key={vital.label}
                  className="flex flex-col-reverse rounded-md bg-field p-2"
                >
                  <dt
                    className="mt-0.5 text-[0.65rem] uppercase tracking-wider
                      text-muted"
                  >
                    {vital.label}
                    {vital.unit && ` (${vital.unit})`}
                  </dt>
                  <dd className="font-mono text-sm font-semibold">
                    {vital.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </section>

      <section aria-labelledby="history-heading">
        <PanelHeading id="history-heading" ruled>
          Patient history
        </PanelHeading>
        <dl className="space-y-1.5">
          {briefing.history.map((item) => (
            <div
              key={item.section}
              className="rounded-lg border border-line bg-panel px-3 py-2.5
                text-sm"
            >
              <dt className="mb-0.5 font-mono text-xs font-semibold">
                {item.section}
              </dt>
              <dd className="whitespace-pre-wrap leading-relaxed text-muted">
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
          <ol className="space-y-3 border-l border-line pl-4 text-sm">
            {briefing.timeline.map((event, i) => (
              <li key={i}>
                <p className="font-mono text-xs uppercase text-muted">
                  Day {event.storyDay}
                  {event.storyTime && ` · ${event.storyTime}`} ·{" "}
                  <span className={SOURCE_STYLE[event.source] ?? "text-ink"}>
                    {event.source}
                  </span>
                </p>
                <p className="whitespace-pre-wrap">{event.body}</p>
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
