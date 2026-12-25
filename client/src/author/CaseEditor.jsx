// Author:      Wajid Ali Saleem Chaudhry
// Description: The case editor — a sidebar of sections (one shown at a
//              time) and a sticky status bar. Saves send the whole
//              document; refusals come back as a list of problems that
//              open their section and focus the input. Staff only.

import { onlineManager } from "@tanstack/react-query"
import { useEffect, useMemo, useReducer, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { Link, useBlocker, useNavigate, useParams } from "react-router"
import { useAuth } from "../auth/auth.js"
import { AttestDialog } from "../components/AttestDialog.jsx"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { ApiError } from "../lib/api.js"
import { dropDraft, keepDraft, readDraft } from "../lib/drafts.js"
import { errorText, latestError } from "../lib/errors.js"
import { useScrollClearance } from "../lib/useScrollClearance.js"
import { usePageTitle } from "../lib/usePageTitle.js"
import { NotFound } from "../pages/NotFound.jsx"
import {
  useAuthorCase,
  useChangeStatus,
  useCreateCase,
  useDeleteCase,
  useSaveCase,
} from "./authorApi.js"
import {
  caseReducer,
  emptyDocument,
  fieldId,
  fromServer,
  localProblems,
  toSaveBody,
} from "./caseDoc.js"
import { CaseHistory } from "./CaseHistory.jsx"
import { ClinicalReview } from "./ClinicalReview.jsx"
import { CaseStatusChip } from "./CaseStatusChip.jsx"
import {
  EditorContext,
  SECTIONS,
  problemLabel,
  sectionOf,
} from "./editorShared.js"
import { EditorSections } from "./EditorSections.jsx"

const BUTTON =
  "rounded-lg px-4 py-2 text-sm font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const PRIMARY = `${BUTTON} bg-accent text-on-accent hover:bg-accent-hover`
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`

// Why the case can't be edited, if it can't
function lockMessage(doc) {
  if (!doc || doc.status === "draft") return null
  return doc.status === "in_review"
    ? "This case is in review, so editing is locked until a reviewer " +
        "sends it back."
    : "This case is published. Unpublish it to edit it."
}

// --- Problems ---

// Problems from a failed save or status change, else null
function problemsOf(error) {
  if (error instanceof ApiError && error.problems) return error.problems
  return null
}

// The problem list: each links to its input; onJump(path) opens that
// input's section and focuses it
function ProblemList({ problems, title, onJump }) {
  const ref = useRef(null)
  // Move focus here when a new list appears, so it is announced
  useEffect(() => ref.current?.focus(), [problems])

  // Open the section holding path, then focus its input
  const focusField = (path) => (event) => {
    event.preventDefault()
    onJump(path)
  }

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className="space-y-2 rounded-xl border border-danger bg-panel p-4"
    >
      <p className="font-semibold text-danger">{title}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {problems.map((problem, index) => (
          <li key={`${problem.field}-${index}`}>
            <a
              href={`#${fieldId(problem.field)}`}
              onClick={focusField(problem.field)}
              className="text-accent hover:underline"
            >
              {problemLabel(problem.field)}
            </a>
            : {problem.message}
          </li>
        ))}
      </ul>
    </div>
  )
}

// --- Unsaved changes ---

// Ask before leaving with unsaved changes: in-app links (a dialog)
// and closing or reloading the tab (the browser's own prompt).
// skip.current is set just before a deliberate navigation.
function useUnsavedGuard(dirty, skip) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty &&
      !skip.current &&
      currentLocation.pathname !== nextLocation.pathname,
  )
  useEffect(() => {
    if (!dirty) return undefined
    // Browsers show their own wording; preventDefault asks for it
    const warn = (event) => event.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  return blocker
}

// --- Section sidebar ---

// One sidebar entry: the number of problems found in it, else a tick
// once it has been started
function SectionLink({ section, active, problems, started, onOpen }) {
  let mark = null
  if (problems > 0) {
    mark = (
      <span
        className="rounded-full bg-danger px-1.5 font-mono text-xs
          text-on-accent"
      >
        <span aria-hidden="true">{problems}</span>
        <span className="sr-only">
          , {problems} problem{problems === 1 ? "" : "s"}
        </span>
      </span>
    )
  } else if (started) {
    mark = (
      <span className="text-accent">
        <span aria-hidden="true">✓</span>
        <span className="sr-only">, started</span>
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={active ? "step" : undefined}
      className="relative flex w-full items-center justify-between gap-3
        rounded-lg border border-transparent px-3 py-2 text-left text-sm
        text-muted transition hover:text-ink
        aria-[current=step]:border-line-strong
        aria-[current=step]:bg-panel aria-[current=step]:font-bold
        aria-[current=step]:text-ink"
    >
      <span>{section.title}</span>
      {mark}
    </button>
  )
}

// --- The form ---

// The signed-in user's kept edits of a case (null = a new one): the
// draft found when the page opened, and drop() to forget it
function useDraft(caseId) {
  const { session } = useAuth()
  const [userId] = useState(session.user.id)
  const id = caseId ?? "new"
  const [found] = useState(() => readDraft(userId, id))
  return { found, userId, id, drop: () => dropDraft(userId, id) }
}

// Editor for doc (null = a new case)
function EditorForm({ doc }) {
  const navigate = useNavigate()
  const skipGuard = useRef(false)
  const draft = useDraft(doc?.id)
  // Whether the form still shows edits from before a sign-in
  const [restored, setRestored] = useState(draft.found !== null)
  // The version the form was filled from; saves name it, so a newer
  // one on the server is never overwritten unseen
  const [base, setBase] = useState(draft.found ? draft.found.base : doc)
  const initial = useMemo(
    () => (base ? fromServer(base) : emptyDocument()),
    [base],
  )
  const [state, dispatch] = useReducer(
    caseReducer,
    draft.found?.state ?? initial,
  )
  const [problems, setProblems] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  // The version on screen when the submit dialog opened, else null
  const [confirmSubmit, setConfirmSubmit] = useState(null)
  const [confirmReload, setConfirmReload] = useState(false)
  // Loading the latest version: null, "loading" or "failed"
  const [reloading, setReloading] = useState(null)
  const heading = useRef(null)
  const [current, setCurrent] = useState(SECTIONS[0].id)

  const create = useCreateCase()
  const save = useSaveCase(doc?.id)
  const changeStatus = useChangeStatus(doc?.id)
  const remove = useDeleteCase(doc?.id)
  const latest = useAuthorCase(doc?.id)
  const busy =
    create.isPending ||
    save.isPending ||
    changeStatus.isPending ||
    remove.isPending ||
    reloading === "loading"

  const body = toSaveBody(state)
  const dirty = JSON.stringify(body) !== JSON.stringify(toSaveBody(initial))

  // Keep unsaved changes in case the session ends under them
  const { userId, id: draftId } = draft
  useEffect(() => {
    if (dirty) keepDraft(userId, draftId, { base, state })
    else dropDraft(userId, draftId)
  }, [userId, draftId, base, state, dirty])

  // Refill the form from a saved version, dropping unsaved changes
  const adopt = (saved) => {
    setBase(saved)
    setRestored(false)
    setProblems(null)
    setReloading(null)
    dispatch({ type: "reset", state: fromServer(saved) })
  }

  // Our own save always refills the form. Anyone else's newer version
  // does only when there is nothing unsaved to lose. While a save is
  // in flight, a newer version may be our own, so wait for the reply.
  const newer = doc !== null && doc.version > base.version
  if (doc && save.data?.version > base.version) adopt(save.data)
  else if (newer && !dirty) adopt(doc)

  usePageTitle(doc && `Editing: ${state.title.trim() || "Untitled case"}`)
  const blocker = useUnsavedGuard(dirty, skipGuard)
  const readOnly = doc !== null && doc.status !== "draft"
  const statusBar = useScrollClearance("top")
  // Only the last action's error; a refused save has its own message
  const failure = latestError([create, save, changeStatus, remove])
  const lastError =
    failure === save.error && failure?.code === "EDIT_CONFLICT" ? null : failure
  // A refused save counts only until the form moves to a newer version
  const conflict =
    (save.error?.code === "EDIT_CONFLICT" &&
      save.variables?.version === base.version) ||
    (newer && dirty && !save.isPending)
  // Deleted, or no longer ours to see, since it was opened
  const gone = latest.error?.status === 404

  // Save (or create) after the form's own checks; resolves to the
  // saved document, or null if nothing was sent or it failed
  const saveNow = async () => {
    // Old refusals no longer apply, even if nothing gets sent
    changeStatus.reset()
    remove.reset()
    const local = localProblems(state)
    if (local.length) {
      setProblems(local)
      return null
    }
    setProblems(null)
    try {
      if (!doc) {
        const created = await create.mutateAsync(body)
        draft.drop()
        skipGuard.current = true
        navigate(`/author/cases/${created.id}`, { replace: true })
        return created
      }
      const saved = await save.mutateAsync({ ...body, version: base.version })
      draft.drop() // here too, as signing out may have closed the form
      return saved
    } catch (error) {
      setProblems(problemsOf(error))
      return null
    }
  }

  // Save if needed, then send the case to review (after the tick)
  const submit = async () => {
    let version = confirmSubmit
    setConfirmSubmit(null)
    if (dirty) {
      const saved = await saveNow()
      if (!saved) return
      version = saved.version
    }
    try {
      await changeStatus.mutateAsync({ version, to: "in_review", attest: true })
      setProblems(null)
    } catch (error) {
      setProblems(problemsOf(error))
    }
  }

  // Drop this form's changes for the newest saved version. If it can't
  // be loaded, the changes stay and the conflict message says so.
  // Offline, a refetch would wait and drop them later, so don't start.
  const reload = async () => {
    setConfirmReload(false)
    if (!onlineManager.isOnline()) {
      setReloading("failed")
      return
    }
    setReloading("loading")
    const result = await latest.refetch()
    if (!result.isSuccess) {
      setReloading("failed")
      return
    }
    save.reset()
    changeStatus.reset()
    remove.reset()
    adopt(result.data)
    heading.current?.focus() // the button that had focus is gone
  }

  // Delete the draft and go back to the list
  const confirmRemove = async () => {
    setConfirmDelete(false)
    setProblems(null) // or they would hide why the delete failed
    try {
      await remove.mutateAsync()
    } catch {
      return // shown with the other errors above the form
    }
    draft.drop()
    skipGuard.current = true
    navigate("/author")
  }

  const context = useMemo(
    () => ({
      state,
      dispatch,
      problems: new Map(
        (problems ?? []).map((problem) => [problem.field, problem.message]),
      ),
      readOnly,
      played: doc?.hasAttempts ?? false,
      saving:
        create.isPending ||
        save.isPending ||
        changeStatus.isPending ||
        reloading === "loading",
    }),
    [
      state,
      problems,
      readOnly,
      doc,
      create.isPending,
      save.isPending,
      changeStatus.isPending,
      reloading,
    ],
  )
  const canSubmit = doc?.nextStatuses.includes("in_review")
  const canDelete = doc && doc.status === "draft" && !doc.hasAttempts
  const position = SECTIONS.findIndex((section) => section.id === current)
  const previous = SECTIONS[position - 1]
  const next = SECTIONS[position + 1]

  // Problems in one section, from the last failed save or submit
  const problemCount = (id) =>
    (problems ?? []).filter((problem) => sectionOf(problem.field) === id).length

  // Open a section and start at the top of it
  const open = (id) => {
    setCurrent(id)
    window.scrollTo?.({ top: 0 })
  }

  // Problem link: open the section holding path, then focus its input
  // (flushSync renders the section first, so the input exists)
  const jumpTo = (path) => {
    flushSync(() => setCurrent(sectionOf(path)))
    document.getElementById(fieldId(path))?.focus()
  }

  if (gone && !dirty) return <NotFound what="case" />

  return (
    <EditorContext.Provider value={context}>
      <div
        className="mx-auto grid w-full max-w-6xl gap-6 px-6 pb-10 pt-4
          grid-cols-1 lg:grid-cols-[15rem_1fr]"
      >
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-6 lg:self-start">
          <nav aria-label="Sections">
            <ol
              className="flex gap-1.5 overflow-x-auto pb-1 lg:flex-col
                lg:overflow-visible"
            >
              {SECTIONS.map((section) => (
                <li key={section.id} className="shrink-0">
                  <SectionLink
                    section={section}
                    active={section.id === current}
                    problems={problemCount(section.id)}
                    started={section.started(state)}
                    onOpen={() => open(section.id)}
                  />
                </li>
              ))}
            </ol>
          </nav>
          <div className="flex flex-wrap gap-2 lg:flex-col">
            {doc && (
              <Link
                to={`/author/cases/${doc.id}/preview`}
                className={`${SECONDARY} text-center`}
              >
                Preview
              </Link>
            )}
            {canSubmit && (
              <button
                type="button"
                onClick={() => setConfirmSubmit(base.version)}
                disabled={busy || conflict || gone}
                className={PRIMARY}
              >
                Submit for review
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={busy || conflict || gone}
                className={`${BUTTON} border border-danger text-danger`}
              >
                Delete
              </button>
            )}
          </div>
        </aside>

        <div className="min-w-0 space-y-5">
          <div
            ref={statusBar}
            className="sticky top-0 z-10 flex flex-wrap items-center gap-3
              rounded-2xl border border-line bg-panel/95 p-4
              backdrop-blur-md"
          >
            <h1
              ref={heading}
              tabIndex={-1}
              className="mr-auto font-serif text-2xl font-black"
            >
              {state.title.trim() || (doc ? "Untitled case" : "New case")}
            </h1>
            {doc && <CaseStatusChip status={doc.status} />}
            <p role="status" className="text-sm text-muted">
              {dirty
                ? "Unsaved changes"
                : doc
                  ? `Saved · v${base.version}`
                  : ""}
            </p>
            {!readOnly && (
              <button
                type="button"
                onClick={saveNow}
                disabled={busy || conflict || gone || (doc && !dirty)}
                className={doc ? SECONDARY : PRIMARY}
              >
                {doc ? "Save" : "Create draft"}
              </button>
            )}
          </div>

          {restored && dirty && (
            <p
              role="status"
              className="rounded-xl border border-line-strong bg-panel p-4
                text-sm"
            >
              We kept the changes you hadn&apos;t saved when you were signed
              out. {!readOnly && !conflict && !gone && "Save to keep them."}
            </p>
          )}
          {lockMessage(doc) && (
            <p
              className="rounded-xl border border-line-strong bg-panel p-4
                text-sm"
            >
              {lockMessage(doc)}
            </p>
          )}
          {doc?.hasAttempts && !readOnly && (
            <p
              className="rounded-xl border border-line-strong bg-panel p-4
                text-sm"
            >
              Players have attempted this case. You can reword it and add rows,
              but not remove rows or change the answer, moves, hints,
              difficulty, costs or what reveals each symptom.
            </p>
          )}
          {readOnly && dirty && !conflict && !gone && (
            <p
              role="alert"
              className="rounded-xl border border-danger bg-panel p-4 text-sm"
            >
              The case was locked before you saved, so your changes can&apos;t
              be saved now. Copy anything you want to keep before you leave.
            </p>
          )}
          {gone && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-xl border
                border-danger bg-panel p-4 text-sm"
            >
              <p className="mr-auto">
                This case is no longer available, so your changes can&apos;t be
                saved. Copy anything you want to keep before you leave.
              </p>
              <button
                type="button"
                onClick={() => latest.refetch()}
                disabled={busy || latest.isFetching}
                className={SECONDARY}
              >
                Check again
              </button>
            </div>
          )}
          {conflict && !gone && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-xl border
                border-danger bg-panel p-4 text-sm"
            >
              <p className="mr-auto">
                A newer version of this case was saved since you opened it, so
                your changes can&apos;t be saved. Copy anything you want to
                keep, then load the latest version.
                {reloading === "failed" && (
                  <span className="mt-1 block text-danger">
                    Could not load the latest version. Please try again.
                  </span>
                )}
              </p>
              <button
                type="button"
                onClick={() => setConfirmReload(true)}
                disabled={busy}
                className={SECONDARY}
              >
                {reloading === "loading" ? "Loading…" : "Load latest version"}
              </button>
            </div>
          )}
          {problems && (
            <ProblemList
              problems={problems}
              onJump={jumpTo}
              title={
                lastError?.code === "CASE_NOT_READY"
                  ? "Not ready for review yet"
                  : "Please fix these first"
              }
            />
          )}
          {lastError && !problems && (
            <p role="alert" className="text-sm text-danger">
              {errorText(lastError)}
            </p>
          )}

          {doc && (
            <ClinicalReview doc={doc} version={base.version} dirty={dirty} />
          )}
          {doc && <CaseHistory caseId={doc.id} />}
          <EditorSections current={current} />

          <div className="flex items-center justify-between gap-3">
            {previous ? (
              <button
                type="button"
                onClick={() => open(previous.id)}
                className={SECONDARY}
              >
                &larr; {previous.title}
              </button>
            ) : (
              <span />
            )}
            {next && (
              <button
                type="button"
                onClick={() => open(next.id)}
                className={SECONDARY}
              >
                {next.title} &rarr;
              </button>
            )}
          </div>
        </div>
      </div>

      <AttestDialog
        open={confirmSubmit !== null}
        title="Submit for review?"
        confirmLabel="Submit"
        onConfirm={submit}
        onCancel={() => setConfirmSubmit(null)}
      >
        The case is locked while it is reviewed.
      </AttestDialog>
      <ConfirmDialog
        open={confirmDelete}
        title="Delete this draft?"
        confirmLabel="Delete"
        onConfirm={confirmRemove}
        onCancel={() => setConfirmDelete(false)}
      >
        The draft and everything in it will be gone for good.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmReload}
        title="Load the latest version?"
        confirmLabel="Load latest"
        onConfirm={reload}
        onCancel={() => setConfirmReload(false)}
      >
        Your unsaved changes to this case will be lost.
      </ConfirmDialog>
      <ConfirmDialog
        open={blocker.state === "blocked"}
        title="Leave without saving?"
        confirmLabel="Leave"
        onConfirm={() => {
          draft.drop()
          blocker.proceed?.()
        }}
        onCancel={() => blocker.reset?.()}
      >
        Your changes to this case haven&apos;t been saved.
      </ConfirmDialog>
    </EditorContext.Provider>
  )
}

// --- Pages ---

// An existing case: load it, then edit it. Once loaded, the form stays
// up even if a later refetch fails, so unsaved changes survive. Kept
// edits of a case that has since gone are shown, to be copied out.
function ExistingCase({ caseId }) {
  const query = useAuthorCase(caseId)
  const { session } = useAuth()
  const gone = query.error?.status === 404
  // Held in state: the form refetches the case when it opens, which
  // blanks the error for a moment and must not close the form
  const [kept, setKept] = useState(null)
  const draft = gone && !kept && readDraft(session.user.id, caseId)
  if (draft) setKept(draft.base)

  const doc = query.data ?? kept
  if (doc) return <EditorForm doc={doc} />
  if (query.isPending) return <Loading />
  if (gone) return <NotFound what="case" />
  return (
    <LoadError
      message="Could not load this case."
      onRetry={() => query.refetch()}
    />
  )
}

// /author/cases/new and /author/cases/:caseId
export function CaseEditor() {
  const { caseId } = useParams()
  return (
    <>
      <p className="mx-auto w-full max-w-6xl px-6 pt-6 text-sm">
        <Link to="/author" className="text-accent hover:underline">
          ← All cases
        </Link>
      </p>
      {caseId ? (
        <ExistingCase key={caseId} caseId={caseId} />
      ) : (
        <EditorForm doc={null} />
      )}
    </>
  )
}
