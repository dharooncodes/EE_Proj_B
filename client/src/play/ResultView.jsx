// Author:      Wajid Ali Saleem Chaudhry
// Description: How the attempt ended, and what the player can do
//              next: try again, reveal the answer, or move on.

import { useState } from "react"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"

// Headline and detail for the ended attempt
function outcome(session, categories) {
  if (session.revealedAt) {
    return { title: "Answer revealed", tone: "text-accent-2" }
  }
  if (session.submission?.isCorrect) {
    return {
      title: "Correct diagnosis",
      tone: "text-accent",
      detail: `You scored ${session.submission.score} points.`,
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

// Result card with retry / reveal choices
export function ResultView({ session, categories, retry, reveal }) {
  const [confirmReveal, setConfirmReveal] = useState(false)
  const result = outcome(session, categories)

  return (
    <section
      aria-labelledby="result-title"
      className="panel-glow space-y-4 rounded-xl border border-line
        bg-panel p-6"
    >
      <h2
        id="result-title"
        className={`font-serif text-2xl uppercase tracking-wide ${result.tone}`}
      >
        {result.title}
      </h2>
      {result.detail && <p className="text-sm">{result.detail}</p>}
      {session.correctCategory && (
        <p className="text-sm">
          The answer:{" "}
          <strong className="text-accent">
            {session.correctCategory.name}
          </strong>
          . Open the medical detail on each result in the Data tab to see why.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {session.canRetry && (
          <button
            type="button"
            disabled={retry.isPending}
            onClick={retry.start}
            className="rounded bg-accent px-4 py-2 text-sm font-semibold
              uppercase tracking-wider text-on-accent hover:opacity-90
              disabled:opacity-50"
          >
            Try again
          </button>
        )}
        {session.canReveal && (
          <button
            type="button"
            disabled={reveal.isPending}
            onClick={() => setConfirmReveal(true)}
            className="rounded border border-accent-2 px-4 py-2 text-sm
              font-semibold uppercase tracking-wider text-accent-2
              hover:bg-accent-2 hover:text-on-accent disabled:opacity-50"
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
