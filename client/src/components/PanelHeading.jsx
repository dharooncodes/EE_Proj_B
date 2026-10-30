// Author:      Wajid Ali Saleem Chaudhry
// Description: Small uppercase heading used inside the play panels.

// <PanelHeading id="…">Patient file</PanelHeading>
export function PanelHeading({ id, className = "mb-3", children }) {
  return (
    <h2
      id={id}
      className={`text-xs font-semibold uppercase tracking-widest
        text-muted ${className}`}
    >
      {children}
    </h2>
  )
}
