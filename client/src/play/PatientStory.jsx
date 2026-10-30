// Author:      Wajid Ali Saleem Chaudhry
// Description: Left panel — the patient file (who, vitals, history)
//              and the story so far, as the mockup's "Patient file".

import { PanelHeading } from "../components/PanelHeading.jsx"

const SOURCE_STYLE = {
  patient: "text-accent",
  nurse: "text-accent-2",
  doctor: "text-ink",
}

// Patient, vitals, history and timeline from the case briefing
export function PatientStory({ briefing }) {
  const detail = [
    briefing.patientAge,
    briefing.patientSex,
    briefing.patientOccupation,
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <section aria-labelledby="patient-file" className="space-y-6">
      <div>
        <PanelHeading id="patient-file">Patient file</PanelHeading>
        <p className="font-serif text-xl">{briefing.patientName}</p>
        <p className="text-sm text-muted">{detail}</p>
      </div>

      {briefing.vitals.length > 0 && (
        <dl className="grid grid-cols-2 gap-3">
          {briefing.vitals.map((vital) => (
            <div
              key={vital.label}
              className="flex flex-col-reverse rounded border border-line
                bg-field p-3 text-center"
            >
              <dt className="text-xs uppercase tracking-wider text-muted">
                {vital.label}
                {vital.unit && ` (${vital.unit})`}
              </dt>
              <dd className="text-lg font-bold text-accent">{vital.value}</dd>
            </div>
          ))}
        </dl>
      )}

      <div>
        <PanelHeading>History</PanelHeading>
        <dl className="space-y-3 text-sm">
          {briefing.history.map((item) => (
            <div key={item.section}>
              <dt className="font-semibold">{item.section}</dt>
              <dd className="whitespace-pre-wrap text-muted">{item.body}</dd>
            </div>
          ))}
        </dl>
      </div>

      {briefing.timeline.length > 0 && (
        <div>
          <PanelHeading>Timeline</PanelHeading>
          <ol className="space-y-3 border-l border-line pl-4 text-sm">
            {briefing.timeline.map((event, i) => (
              <li key={i}>
                <p className="text-xs uppercase tracking-wider text-muted">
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
        </div>
      )}
    </section>
  )
}
