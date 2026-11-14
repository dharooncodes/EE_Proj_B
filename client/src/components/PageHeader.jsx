// Author:      Wajid Ali Saleem Chaudhry
// Description: Page title row in the Bold style — heavy serif word
//              over an accent sans word, subtitle, optional aside.

// <PageHeader title="Clinical" accent="Disciplines" subtitle="…" />
export function PageHeader({ title, accent, subtitle, aside = null }) {
  return (
    <div
      className="mb-8 flex flex-col justify-between gap-6 sm:flex-row
        sm:items-end"
    >
      <div>
        <h1
          className="font-serif text-4xl font-black uppercase leading-[0.98]
            md:text-6xl"
        >
          {title}{" "}
          {accent && (
            <span className="block font-sans font-extrabold text-accent">
              {accent}
            </span>
          )}
        </h1>
        {subtitle && (
          <p
            className="mt-3 text-xs font-extrabold uppercase tracking-[0.12em]
              text-muted"
          >
            {subtitle}
          </p>
        )}
      </div>
      {aside}
    </div>
  )
}
