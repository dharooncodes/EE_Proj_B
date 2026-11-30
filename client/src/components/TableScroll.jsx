// Author:      Wajid Ali Saleem Chaudhry
// Description: The box a data table scrolls sideways in, so a narrow
//              screen never scrolls the whole page (WCAG 1.4.10). It
//              takes focus so the keyboard can scroll it too.

// label names the box; relative keeps sr-only text inside it
export function TableScroll({ label, className = "", children }) {
  return (
    <div
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex
      tabIndex={0}
      className={`relative overflow-x-auto ${className}`}
    >
      {children}
    </div>
  )
}
