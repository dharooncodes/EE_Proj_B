// Author:      Wajid Ali Saleem Chaudhry
// Description: A case as players will see it, with every result
//              unlocked and the answer shown, plus how it plays (costs
//              and what reveals each symptom) and the review buttons.
//              Staff only; loaded on demand.

import { Link, useParams } from "react-router"
import { LoadError, Loading } from "../components/Loading.jsx"
import { usePageTitle } from "../lib/usePageTitle.js"
import { PanelHeading } from "../components/PanelHeading.jsx"
import { CaseBrief } from "../play/CaseBrief.jsx"
import { EvidenceBoard } from "../play/EvidenceBoard.jsx"
import { PatientFile } from "../play/PatientFile.jsx"
import { NotFound } from "../pages/NotFound.jsx"
import { ReviewActions } from "../review/ReviewActions.jsx"
import { useCasePreview } from "./authorApi.js"
import { CaseStatusChip } from "./CaseStatusChip.jsx"
import { ReviewStateChip } from "./ReviewStateChip.jsx"

// Costs of each action, and which action reveals each symptom
function HowItPlays({ preview }) {
  const labels = new Map(preview.actions.map((a) => [a.id, a.label]))
  return (
    <div className="space-y-6">
      <section aria-labelledby="costs-heading">
        <PanelHeading id="costs-heading" ruled>
          What players can do
        </PanelHeading>
        <ul className="space-y-1.5 text-sm">
          {preview.actions.map((action) => (
            <li key={action.id} className="flex justify-between gap-3">
              <span>{action.label}</span>
              <span className="font-mono text-muted">
                {action.kind === "consult"
                  ? "free hint"
                  : `${action.cost} move${action.cost === 1 ? "" : "s"}`}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="reveals-heading">
        <PanelHeading id="reveals-heading" ruled>
          What reveals each symptom
        </PanelHeading>
        <ul className="space-y-1.5 text-sm">
          {preview.symptoms.map((symptom) => (
            <li key={symptom.name}>
              <span
                className={symptom.isKeySymptom ? "font-bold text-ink" : ""}
              >
                {symptom.name}
                {symptom.isKeySymptom && " (key)"}
              </span>
              <span className="block text-xs text-muted">
                {symptom.revealedBy
                  ? `Revealed by ${labels.get(symptom.revealedBy)}`
                  : "Known from the start"}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

// The preview: banners, the play view's board and file, how it plays
function Preview({ preview }) {
  usePageTitle(`Preview: ${preview.title}`)
  // The board shows a session's unlocked results: here, all of them
  const everything = { actions: preview.actions, symptoms: preview.symptoms }

  return (
    <div className="flex flex-1 flex-col">
      <div
        className="flex flex-wrap items-center gap-3 border-b border-line
          bg-page/80 px-4 py-3 sm:px-6"
      >
        <Link
          to={`/author/cases/${preview.id}`}
          className="text-sm text-accent hover:underline"
        >
          ← Back to the editor
        </Link>
        <p className="mr-auto text-sm font-semibold uppercase tracking-wider">
          Preview — not playable
        </p>
        <CaseStatusChip status={preview.status} />
        <ReviewStateChip state={preview.reviewState} labelled />
        <ReviewActions caseInfo={preview} canApprove />
      </div>
      <CaseBrief brief={preview} />
      <p
        className="border-b border-line bg-panel px-4 py-3 text-sm
          sm:px-6"
      >
        <span className="font-semibold">Answer: </span>
        {preview.correctCategory?.name ?? "not chosen yet"}
      </p>
      <div
        className="grid flex-1 gap-px bg-line
          lg:grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)_minmax(16rem,19rem)]"
      >
        <aside aria-label="How it plays" className="bg-field/40 p-4">
          <HowItPlays preview={preview} />
        </aside>
        <div className="bg-page p-4 sm:p-6">
          <EvidenceBoard briefing={preview} session={everything} />
        </div>
        <aside aria-label="Patient file" className="bg-field/40 p-4">
          <PatientFile
            briefing={preview}
            session={everything}
            withNotes={false}
          />
        </aside>
      </div>
    </div>
  )
}

// /author/cases/:caseId/preview
export function CasePreview() {
  const { caseId } = useParams()
  const preview = useCasePreview(caseId)
  if (preview.isPending) return <Loading />
  if (preview.error?.status === 404) return <NotFound what="case" />
  if (preview.isError) {
    return (
      <LoadError
        message="Could not load the preview."
        onRetry={() => preview.refetch()}
      />
    )
  }
  return <Preview preview={preview.data} />
}
