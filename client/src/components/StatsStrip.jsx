// Author:      Wajid Ali Saleem Chaudhry
// Description: The player's score, streak and cases completed
//              (GET /me/stats), shown above the discipline grid.

import { useStats } from "../lib/queries.js"

// One labelled figure; the headline one (score) takes the accent
function Stat({ label, value, accent = false }) {
  return (
    <div className="text-right">
      <dt
        className="text-xs font-extrabold uppercase tracking-[0.12em]
          text-muted"
      >
        {label}
      </dt>
      <dd
        className={`font-serif text-3xl font-black ${
          accent ? "text-accent" : "text-ink"
        }`}
      >
        {value}
      </dd>
    </div>
  )
}

// The three figures; quietly absent while loading or on error
export function StatsStrip() {
  const { data } = useStats()
  if (!data) return null

  return (
    <dl aria-label="Your progress" className="flex gap-8">
      <Stat label="Score" value={data.totalScore} accent />
      <Stat label="Streak" value={data.currentStreak} />
      <Stat label="Completed" value={data.casesCompleted} />
    </dl>
  )
}
