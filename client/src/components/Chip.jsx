// Author:      Wajid Ali Saleem Chaudhry
// Description: Small rounded status label (case status, difficulty).

const TONES = {
  muted: "border-line text-muted",
  accent: "border-accent text-accent",
  "accent-2": "border-accent-2 text-accent-2",
  danger: "border-danger text-danger",
}

// <Chip tone="accent">Solved</Chip>
export function Chip({ tone = "muted", children }) {
  return (
    <span
      className={`inline-block rounded-full border px-2 py-0.5 text-xs
        font-semibold uppercase tracking-wider ${TONES[tone]}`}
    >
      {children}
    </span>
  )
}
