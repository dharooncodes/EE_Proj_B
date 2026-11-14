// Author:      Wajid Ali Saleem Chaudhry
// Description: Landing page — hero with the game's pitch and a "Start a
//              case" call to action, then a three-step how-it-works.

import { Link } from "react-router"
import { useAuth } from "../auth/auth.js"

// Why the last session ended -> what the landing page says
const ENDED_MESSAGES = {
  expired: "Your session expired. Please sign in again.",
  deleted: "This account has been deleted.",
}

const STEPS = [
  {
    title: "Read the file",
    body: "History, vitals and what the nurses saw on the ward.",
  },
  {
    title: "Investigate",
    body: "Each test costs a move. A senior colleague can point the way.",
  },
  {
    title: "Give your verdict",
    body: "Name the cause, say how sure you are, and see your score.",
  },
]

// Signed in: straight to the cases. Signed out: sign in, then cases.
const START_TARGET = {
  in: "/disciplines",
  out: "/?auth=login&next=%2Fdisciplines",
}

// Hero, call to action and how-it-works steps
export function Landing() {
  const { session, ended } = useAuth()

  return (
    <section
      className="mx-auto w-full max-w-[75rem] px-6 pb-14 pt-16 sm:px-10
        sm:pt-20"
    >
      {ended && !session && (
        <p role="status" className="mb-6 text-sm text-ink-2">
          {ENDED_MESSAGES[ended]}
        </p>
      )}
      <p className="font-mono text-sm text-accent">
        {"// clinical reasoning game"}
      </p>
      <h1
        className="mt-4 font-serif text-5xl font-black uppercase
          leading-[0.98] sm:text-7xl lg:text-[5.5rem]"
      >
        Ten moves.{" "}
        <span className="block font-sans font-extrabold text-accent">
          One diagnosis.
        </span>
      </h1>
      <p className="mt-7 max-w-xl text-lg leading-relaxed text-ink-2">
        Read the patient file, choose your investigations, and make your
        accusation before the moves run out. Fewer moves, higher score.
      </p>
      <div className="mt-9 flex flex-wrap items-center gap-4">
        <Link
          to={session ? START_TARGET.in : START_TARGET.out}
          className="cta-glow rounded-xl bg-accent px-8 py-4 font-extrabold
            uppercase tracking-widest text-on-accent transition
            hover:bg-accent-hover"
        >
          Start a case
        </Link>
        <Link
          to="/about"
          className="border-b-2 border-line-strong px-2 py-4 text-sm
            font-bold uppercase tracking-widest text-ink transition
            hover:border-accent"
        >
          About the game
        </Link>
      </div>
      <ol className="mt-20 grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li
            key={step.title}
            className="rounded-2xl border border-line bg-panel p-6"
          >
            <span
              aria-hidden="true"
              className="font-serif text-5xl font-black leading-none
                text-accent"
            >
              {String(i + 1).padStart(2, "0")}
            </span>
            <h2
              className="mb-1.5 mt-3 text-sm font-extrabold uppercase
                tracking-widest"
            >
              {step.title}
            </h2>
            <p className="leading-relaxed text-muted">{step.body}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
