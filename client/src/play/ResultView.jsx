// Author:      Wajid Ali Saleem Chaudhry
// Description: How the attempt ended, and what the player can do
//              next: try again, reveal the answer, replay a finished
//              case for practice, or move on.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { ReportProblem } from "../reports/ReportProblem.jsx"

// Headline and detail for the ended attempt
function outcome(session, categories) {
  if (session.revealedAt) {
    return { title: "Answer revealed", tone: "text-ink" }
  }
  if (session.submission?.isCorrect) {
    return {
      title: "Correct diagnosis",
      tone: "text-accent",
      detail: session.isPractice
        ? "Practice run, so no points: your score is unchanged."
        : `You scored ${session.submission.score} points.`,
    }
  }
  if (!session.submission) {
    return {
      title: "Out of points",
      tone: "text-danger",
      detail: "This attempt ran out of points before a diagnosis.",
    }
  }
  const guess = categories.find(
    (c) => c.id === session.submission.hypothesisCategoryId,
  )
  return {
    title: "Not quite",
    tone: "text-danger",
    detail: `${guess?.name ?? "That"} isn't the cause. No points this time.`,
  }
}

// Result card with retry / reveal choices, and the report link when
// the case can still be seen (reportable)
export function ResultView({
  session,
  categories,
  retry,
  reveal,
  reportable = false,
}) {
  const [confirmReveal, setConfirmReveal] = useState(false)
  const result = outcome(session, categories)

  return (
    <section
      aria-labelledby="result-title"
      className="space-y-4 rounded-2xl border border-line bg-panel p-6"
    >
      <h2
        id="result-title"
        className={`font-serif text-4xl font-black ${result.tone}`}
      >
        {result.title}
      </h2>
      {result.detail && <p className="text-ink-2">{result.detail}</p>}
      {session.correctCategory && (
        <p className="text-sm">
          The answer:{" "}
          <strong className="text-accent">
            {session.correctCategory.name}
          </strong>
          . Open the medical detail on each piece of evidence to see why.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {session.canRetry && (
          <button
            type="button"
            disabled={retry.isPending}
            onClick={retry.start}
            className="cta-glow rounded-xl bg-accent px-6 py-3.5 text-sm
              font-extrabold uppercase tracking-widest text-on-accent
              transition hover:bg-accent-hover disabled:opacity-50"
          >
            Try again
          </button>
        )}
        {session.canPractice && (
          <button
            type="button"
            disabled={retry.isPending}
            onClick={retry.practice}
            className="rounded-xl border border-line-strong px-6 py-3.5
              text-sm font-extrabold uppercase tracking-widest text-ink
              transition hover:border-accent disabled:opacity-50"
          >
            Replay{" "}
            <span
              className="font-mono font-medium normal-case
              tracking-normal text-accent-2-ink"
            >
              +0 pts
            </span>
          </button>
        )}
        {session.canReveal && (
          <button
            type="button"
            disabled={reveal.isPending}
            onClick={() => setConfirmReveal(true)}
            className="rounded-xl border border-line-strong px-6 py-3.5
              text-sm font-extrabold uppercase tracking-widest text-ink
              transition hover:border-accent disabled:opacity-50"
          >
            Reveal answer
          </button>
        )}
      </div>
      {session.canRetry && (
        <p className="text-xs text-muted">
          A new attempt starts with fewer points and a full set of moves.
        </p>
      )}
      {session.canPractice && (
        <p className="text-xs text-muted">
          Replays are practice: play as often as you like, for no points.
        </p>
      )}
      {reportable && <ReportProblem caseId={session.caseId} />}
      <ConfirmDialog
        open={confirmReveal}
        title="Reveal the answer?"
        confirmLabel="Reveal"
        onCancel={() => setConfirmReveal(false)}
        onConfirm={() => {
          setConfirmReveal(false)
          reveal.mutate()
        }}
      >
        You won&apos;t be able to try this case again, and it scores no points.
      </ConfirmDialog>
    </section>
  )
}
