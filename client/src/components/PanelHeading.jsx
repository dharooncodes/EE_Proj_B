// Author:      Wajid Ali Saleem Chaudhry
// Description: Small bold uppercase label used inside the play panels,
//              optionally underlined or trailed by a rule.

// <PanelHeading ruled>Evidence collected</PanelHeading>
// ruled = line underneath; trailing = line running out to the right
export function PanelHeading({ id, ruled, trailing, children }) {
  const rule = ruled ? "border-b border-line pb-2" : ""
  return (
    <h2
      id={id}
      className={`mb-3.5 flex items-center gap-2 text-xs font-extrabold
        uppercase tracking-[0.12em] text-muted ${rule}`}
    >
      {children}
      {trailing && <span aria-hidden="true" className="h-px flex-1 bg-line" />}
    </h2>
  )
}
