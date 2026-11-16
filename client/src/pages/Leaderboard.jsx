// Author:      Wajid Ali Saleem Chaudhry
// Description: Leaderboard page. There is no ranking API yet, so it
//              explains that rankings are coming and links back to play.

import { Link } from "react-router"
import { PageHeader } from "../components/PageHeader.jsx"

// Empty state until the server exposes player rankings
export function Leaderboard() {
  return (
    <section className="mx-auto w-full max-w-5xl p-6">
      <PageHeader
        title="Leader"
        accent="board"
        subtitle="Top scores across every case"
      />
      <div
        className="rounded-2xl border border-dashed border-line-strong
          bg-panel p-8 text-center"
      >
        <p className="font-serif text-2xl font-bold">Rankings are coming</p>
        <p className="mt-2 text-muted">
          Scores from solved cases will appear here soon. Until then,{" "}
          <Link to="/disciplines" className="text-accent hover:underline">
            pick a case
          </Link>{" "}
          and build up your points.
        </p>
      </div>
    </section>
  )
}
