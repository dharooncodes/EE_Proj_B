// Author:      Wajid Ali Saleem Chaudhry
// Description: Small rounded status label (case status, difficulty).

const TONES = {
  muted: "border-line text-muted",
  accent: "border-accent text-accent",
  strong: "border-line-strong text-ink-2",
  danger: "border-danger text-danger",
  accent2: "border-accent-2 text-accent-2-ink",
}

// <Chip tone="accent">Solved</Chip>
export function Chip({ tone = "muted", children }) {
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 font-mono
        text-xs font-medium uppercase tracking-wider ${TONES[tone]}`}
    >
      {children}
    </span>
  )
}
