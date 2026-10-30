// Author:      Wajid Ali Saleem Chaudhry
// Description: About Us page from about_us.html — the team.

import { PageHeader } from "../components/PageHeader.jsx"
import { STUDIO, TEAM } from "../content/team.js"

// "Robin Callie Pounder" -> "RP"
const initials = (name) => {
  const words = name.split(" ")
  return words[0][0] + words.at(-1)[0]
}

// Team grid
export function About() {
  return (
    <section className="mx-auto w-full max-w-5xl p-6">
      <PageHeader title="The" accent="Team" subtitle={STUDIO} />
      <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {TEAM.map((member) => (
          <li
            key={member.name}
            className="panel-glow flex flex-col items-center gap-3
              rounded-xl border border-line bg-panel p-6 text-center"
          >
            <span
              aria-hidden="true"
              className="flex h-20 w-20 items-center justify-center
                rounded-full border-2 border-accent text-2xl font-bold
                text-accent"
            >
              {initials(member.name)}
            </span>
            <h2 className="font-bold uppercase tracking-wider">
              {member.name}
            </h2>
            <p className="text-sm text-muted">{member.role}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
