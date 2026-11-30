// Author:      Wajid Ali Saleem Chaudhry
// Description: Case header — back link, title, summary and quick facts,
//              with an optional aside (the play view's counters) and
//              footer (the report link) — for the play view and the
//              authors' preview. The disclaimer strip sits above it
//              (S22); the credit line ends it (H6).

import { Link } from "react-router"
import { creditLine } from "../author/clinicalReview.js"
import { DisclaimerStrip } from "../components/Disclaimer.jsx"

// Disclaimer strip, then the header: optional back link, case title,
// summary, facts, footer and aside
export function CaseBrief({ brief, back = null, aside = null, footer = null }) {
  const facts = [
    brief.difficulty,
    `${brief.patientAge} · ${brief.patientSex}`,
    `${brief.startingMoves} moves`,
    `${brief.hintLimit} free hint${brief.hintLimit === 1 ? "" : "s"}`,
  ]
  return (
    <>
      <DisclaimerStrip />
      <header
        className="flex flex-wrap items-center justify-between gap-x-7
          gap-y-4 border-b border-line bg-header px-4 py-5
          sm:px-10"
      >
        <div className="min-w-0 flex-[1_1_28rem]">
          {back && (
            <Link
              to={back.to}
              className="text-xs font-extrabold uppercase tracking-[0.12em]
                text-muted transition hover:text-accent"
            >
              &larr; {back.label}
            </Link>
          )}
          <h1
            className="mt-2 font-serif text-2xl font-black leading-tight
              sm:text-4xl"
          >
            {brief.title}
          </h1>
          <p
            className="mt-2 max-w-3xl whitespace-pre-wrap leading-relaxed
              text-ink-2"
          >
            {brief.summary}
          </p>
          <ul
            aria-label="Case facts"
            className="mt-2.5 flex flex-wrap gap-x-3 font-mono text-xs
              uppercase tracking-wider text-muted"
          >
            {facts.map((fact, i) => (
              <li key={fact}>
                {i > 0 && (
                  <span aria-hidden="true" className="mr-3">
                    ·
                  </span>
                )}
                {fact}
              </li>
            ))}
          </ul>
          {brief.organizationName && (
            <p className="mt-2 text-xs text-muted">{creditLine(brief)}</p>
          )}
          {footer && <div className="mt-3">{footer}</div>}
        </div>
        {aside}
      </header>
    </>
  )
}
