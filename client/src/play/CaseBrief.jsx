// Author:      Wajid Ali Saleem Chaudhry
// Description: Case banner — title, summary and quick-fact tags — for
//              the play view and the authors' preview.

// Banner: case title, summary and quick-fact tags
export function CaseBrief({ brief }) {
  const tags = [
    { text: brief.difficulty, tone: "border-warn/40 text-warn" },
    {
      text: `${brief.patientAge} · ${brief.patientSex}`,
      tone: "border-accent/40 text-accent",
    },
    {
      text: `${brief.startingMoves} moves`,
      tone: "border-accent/40 text-accent",
    },
    {
      text: `${brief.hintLimit} free hint${brief.hintLimit === 1 ? "" : "s"}`,
      tone: "border-danger/40 text-danger",
    },
  ]
  return (
    <div
      className="flex items-start gap-4 border-b border-line bg-panel/40
        px-4 py-4 sm:px-6"
    >
      <span
        aria-hidden="true"
        className="flex h-11 w-11 shrink-0 items-center justify-center
          rounded-lg border border-warn/30 bg-warn/10 text-xl"
      >
        🏥
      </span>
      <div className="min-w-0">
        <h1 className="font-serif text-xl">{brief.title}</h1>
        <p className="mt-1 max-w-4xl whitespace-pre-wrap text-sm text-muted">
          {brief.summary}
        </p>
        <ul aria-label="Case facts" className="mt-2 flex flex-wrap gap-1.5">
          {tags.map((tag) => (
            <li
              key={tag.text}
              className={`rounded border px-2 py-0.5 font-mono text-[0.7rem]
                uppercase tracking-wider ${tag.tone}`}
            >
              {tag.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
