// Author:      Wajid Ali Saleem Chaudhry
// Description: The player's score, streak and cases completed
//              (GET /me/stats), shown above the discipline grid.

import { useStats } from "../lib/queries.js"

// One labelled figure
function Stat({ label, value }) {
  return (
    <div className="text-right">
      <dt className="text-xs uppercase tracking-widest text-muted">{label}</dt>
      <dd className="text-xl font-bold text-accent">{value}</dd>
    </div>
  )
}

// The three figures; quietly absent while loading or on error
export function StatsStrip() {
  const { data } = useStats()
  if (!data) return null

  return (
    <dl aria-label="Your progress" className="flex gap-6">
      <Stat label="Score" value={data.totalScore} />
      <Stat label="Streak" value={data.currentStreak} />
      <Stat label="Completed" value={data.casesCompleted} />
    </dl>
  )
}
