// Author:      Wajid Ali Saleem Chaudhry
// Description: Page title row in the mockups' style — serif word plus
//              a glowing second word, subtitle, and an optional aside.

// <PageHeader title="Clinical" accent="Disciplines" subtitle="…" />
export function PageHeader({ title, accent, subtitle, aside = null }) {
  return (
    <div
      className="mb-8 flex flex-col justify-between gap-4 border-b
        border-line pb-4 sm:flex-row sm:items-end"
    >
      <div>
        <h1 className="font-serif text-3xl uppercase tracking-wide md:text-4xl">
          {title}{" "}
          {accent && (
            <span className="neon-text font-sans font-bold">{accent}</span>
          )}
        </h1>
        {subtitle && (
          <p className="mt-2 text-xs uppercase tracking-widest text-muted">
            {subtitle}
          </p>
        )}
      </div>
      {aside}
    </div>
  )
}
