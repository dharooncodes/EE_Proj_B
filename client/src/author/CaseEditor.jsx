// Author:      Wajid Ali Saleem Chaudhry
// Description: The case editor — one page of sections with a sticky
//              status bar. Saves send the whole document; refusals
//              come back as a list of problems that link to their
//              inputs. Staff only; loaded on demand.

import { useEffect, useMemo, useReducer, useRef, useState } from "react"
import { Link, useBlocker, useNavigate, useParams } from "react-router"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { LoadError, Loading } from "../components/Loading.jsx"
import { ApiError } from "../lib/api.js"
import { errorText } from "../lib/errors.js"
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
import { CaseStatusChip } from "./CaseStatusChip.jsx"
import { EditorContext, SECTIONS } from "./editorShared.js"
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

// The problem list: each links to (and focuses) its input
function ProblemList({ problems, title }) {
  const ref = useRef(null)
  // Move focus here when a new list appears, so it is announced
  useEffect(() => ref.current?.focus(), [problems])

  // Focus the input for path (scrolling is done by the anchor)
  const focusField = (path) => () => {
    document.getElementById(fieldId(path))?.focus()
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
              {problem.field}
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

// --- The form ---

// Editor for doc (null = a new case)
function EditorForm({ doc }) {
  const navigate = useNavigate()
  const skipGuard = useRef(false)
  const initial = useMemo(
    () => (doc ? fromServer(doc) : emptyDocument()),
    [doc],
  )
  const [state, dispatch] = useReducer(caseReducer, initial)
  const [problems, setProblems] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  // A newer server version (after a save or reload) replaces the form
  const [seenVersion, setSeenVersion] = useState(doc?.version)
  if (doc && doc.version !== seenVersion) {
    setSeenVersion(doc.version)
    dispatch({ type: "reset", state: initial })
  }

  const create = useCreateCase()
  const save = useSaveCase(doc?.id)
  const changeStatus = useChangeStatus(doc?.id)
  const remove = useDeleteCase(doc?.id)
  const latest = useAuthorCase(doc?.id)
  const busy =
    create.isPending ||
    save.isPending ||
    changeStatus.isPending ||
    remove.isPending

  const body = toSaveBody(state)
  const dirty = JSON.stringify(body) !== JSON.stringify(toSaveBody(initial))
  const blocker = useUnsavedGuard(dirty, skipGuard)
  const readOnly = doc !== null && doc.status !== "draft"
  const lastError = [create, save, changeStatus, remove].find(
    (m) => m.isError,
  )?.error
  const conflict = lastError?.code === "EDIT_CONFLICT"

  // Save (or create) after the form's own checks; resolves to the
  // saved document, or null if nothing was sent or it failed
  const saveNow = async () => {
    const local = localProblems(state)
    if (local.length) {
      setProblems(local)
      return null
    }
    setProblems(null)
    try {
      if (!doc) {
        const created = await create.mutateAsync(body)
        skipGuard.current = true
        navigate(`/author/cases/${created.id}`, { replace: true })
        return created
      }
      return await save.mutateAsync({ ...body, version: doc.version })
    } catch (error) {
      setProblems(problemsOf(error))
      return null
    }
  }

  // Save if needed, then send the case to review
  const submit = async () => {
    if (dirty && !(await saveNow())) return
    try {
      await changeStatus.mutateAsync({ to: "in_review" })
      setProblems(null)
    } catch (error) {
      setProblems(problemsOf(error))
    }
  }

  // Drop this form's changes for the newest saved version
  const reload = () => {
    save.reset()
    setProblems(null)
    latest.refetch()
  }

  // Delete the draft and go back to the list
  const confirmRemove = async () => {
    setConfirmDelete(false)
    try {
      await remove.mutateAsync()
    } catch {
      return // shown with the other errors above the form
    }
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
      saving: create.isPending || save.isPending,
    }),
    [state, problems, readOnly, doc, create.isPending, save.isPending],
  )
  const canSubmit = doc?.nextStatuses.includes("in_review")
  const canDelete = doc && doc.status === "draft" && !doc.hasAttempts

  return (
    <EditorContext.Provider value={context}>
      <div
        className="mx-auto grid w-full max-w-6xl gap-6 p-6
          lg:grid-cols-[12rem_1fr]"
      >
        <nav aria-label="Sections" className="hidden lg:block">
          <ul className="sticky top-24 space-y-2 text-sm">
            {SECTIONS.map(([id, title]) => (
              <li key={id}>
                <a
                  href={`#section-${id}`}
                  className="text-muted hover:text-accent"
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">
          <div
            className="sticky top-0 z-10 flex flex-wrap items-center gap-3
              rounded-xl border border-line bg-page/90 p-4 backdrop-blur-md"
          >
            <h1 className="mr-auto font-serif text-xl">
              {state.title.trim() || (doc ? "Untitled case" : "New case")}
            </h1>
            {doc && <CaseStatusChip status={doc.status} />}
            <p role="status" className="text-sm text-muted">
              {dirty ? "Unsaved changes" : doc ? `Saved · v${doc.version}` : ""}
            </p>
            {!readOnly && (
              <button
                type="button"
                onClick={saveNow}
                disabled={busy || (doc && !dirty)}
                className={SECONDARY}
              >
                {doc ? "Save" : "Create draft"}
              </button>
            )}
            {canSubmit && (
              <button
                type="button"
                onClick={submit}
                disabled={busy}
                className={PRIMARY}
              >
                Submit for review
              </button>
            )}
            {doc && (
              <Link
                to={`/author/cases/${doc.id}/preview`}
                className={SECONDARY}
              >
                Preview
              </Link>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={busy}
                className={`${BUTTON} border border-danger text-danger`}
              >
                Delete
              </button>
            )}
          </div>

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
          {conflict && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 rounded-xl border
                border-danger bg-panel p-4 text-sm"
            >
              <p className="mr-auto">
                Someone else saved this case since you opened it. Reload to see
                their changes (yours will be lost).
              </p>
              <button type="button" onClick={reload} className={SECONDARY}>
                Reload
              </button>
            </div>
          )}
          {problems && (
            <ProblemList
              problems={problems}
              title={
                lastError?.code === "CASE_NOT_READY"
                  ? "Not ready for review yet"
                  : "Please fix these first"
              }
            />
          )}
          {lastError && !problems && !conflict && (
            <p role="alert" className="text-sm text-danger">
              {errorText(lastError)}
            </p>
          )}

          {doc && <CaseHistory caseId={doc.id} />}
          <EditorSections />
        </div>
      </div>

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
        open={blocker.state === "blocked"}
        title="Leave without saving?"
        confirmLabel="Leave"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      >
        Your changes to this case haven&apos;t been saved.
      </ConfirmDialog>
    </EditorContext.Provider>
  )
}

// --- Pages ---

// An existing case: load it, then edit it
function ExistingCase({ caseId }) {
  const query = useAuthorCase(caseId)
  if (query.isPending) return <Loading />
  if (query.error?.status === 404) return <NotFound what="case" />
  if (query.isError) {
    return (
      <LoadError
        message="Could not load this case."
        onRetry={() => query.refetch()}
      />
    )
  }
  return <EditorForm doc={query.data} />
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
