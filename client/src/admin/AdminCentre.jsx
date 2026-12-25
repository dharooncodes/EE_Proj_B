// Author:      Wajid Ali Saleem Chaudhry
// Description: The internal team's command centre — platform counts,
//              organisations (provision a university) and every user's
//              role and org, and the audit log. Staff only; loaded on
//              demand.

import { useEffect, useId, useRef, useState } from "react"
import { TableScroll } from "../components/TableScroll.jsx"
import { PasswordDialog } from "../auth/PasswordDialog.jsx"
import { useProfile } from "../auth/profile.js"
import { Reauthenticate } from "../auth/Reauthenticate.jsx"
import { STATUS_LABELS } from "../author/editorShared.js"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { Modal } from "../components/Modal.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { errorText } from "../lib/errors.js"
import { counted } from "../lib/plural.js"
import { periodText } from "../lib/retention.js"
import { ROLE_LABELS } from "../lib/roles.js"
import {
  useCreateOrg,
  useOrgs,
  usePlaceUser,
  useStats,
  useUsers,
} from "./adminApi.js"
import { ReportQueue } from "../reports/ReportQueue.jsx"
import { AuditLog } from "./AuditLog.jsx"
import { OrgActions } from "./Offboarding.jsx"
import { ResetTwoStep } from "./ResetTwoStep.jsx"
import { RetentionControl } from "./RetentionControl.jsx"

const PANEL = "space-y-4 rounded-xl border border-line bg-panel p-6"
const BUTTON =
  "rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-widest " +
  "disabled:opacity-50"
const PRIMARY = `${BUTTON} bg-accent text-on-accent hover:bg-accent-hover`
const SECONDARY = `${BUTTON} border border-line-strong hover:text-accent`

// --- Stats ---

// Platform counts as tiles
function Stats() {
  const stats = useStats()
  if (stats.isPending) return <Loading />
  if (stats.isError) {
    return (
      <LoadError
        message="Could not load the counts."
        onRetry={() => stats.refetch()}
      />
    )
  }
  const { organizations, users, cases, activeSessions } = stats.data
  const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0)
  // "1 admin · 2 authors" from counts and their labels; plural adds
  // an s to nouns (roles) but not to states ("in review")
  const breakdown = (counts, labels, plural) =>
    Object.entries(labels)
      .map(([key, label]) => {
        const count = counts[key] ?? 0
        const s = plural && count !== 1 ? "s" : ""
        return `${count} ${label.toLowerCase()}${s}`
      })
      .join(" · ")
  const tiles = [
    ["Organisations", organizations, null],
    ["Users", total(users), breakdown(users, ROLE_LABELS, true)],
    ["Cases", total(cases), breakdown(cases, STATUS_LABELS, false)],
    ["Attempts in progress", activeSessions, null],
  ]
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {tiles.map(([label, value, detail]) => (
        <div key={label} className="rounded-xl border border-line bg-panel p-4">
          <dt className="text-xs uppercase tracking-wider text-muted">
            {label}
          </dt>
          <dd className="font-mono text-2xl font-semibold">{value}</dd>
          {detail && <dd className="text-xs text-muted">{detail}</dd>}
        </div>
      ))}
    </dl>
  )
}

// --- Organisations ---

// Form for a new university and (optionally) its first org admin;
// naming one asks for the password when the sign-in is stale
function ProvisionDialog({ open, onClose }) {
  const { data: profile } = useProfile()
  const create = useCreateOrg()
  const [reauth, setReauth] = useState(false)
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const nameId = useId()
  const emailId = useId()

  // Close and forget what was typed
  const close = () => {
    setName("")
    setEmail("")
    setReauth(false)
    create.reset()
    onClose()
  }

  // Create the org; the dialog then shows its join code
  const createNow = () =>
    create.mutate(
      { name: name.trim(), orgAdminEmail: email.trim() || null },
      {
        onError: (error) => {
          if (error.code === "REAUTH_REQUIRED") setReauth(true)
        },
      },
    )

  // Send the form
  const submit = (event) => {
    event.preventDefault()
    createNow()
  }

  const failed = create.isError && create.error?.code !== "REAUTH_REQUIRED"
  return (
    <Modal open={open} onClose={close} title="Provision organisation">
      {reauth ? (
        <Reauthenticate
          email={profile.email}
          purpose={`make ${email.trim()} an org admin`}
          confirmLabel="Confirm and create"
          onCancel={close}
          onConfirmed={() => {
            setReauth(false)
            createNow()
          }}
        />
      ) : create.isSuccess ? (
        <div className="space-y-4">
          <p className="text-sm">
            <strong>{create.data.name}</strong> is ready. Its join code is
          </p>
          <p className="font-mono text-2xl tracking-widest">
            {create.data.joinCode}
          </p>
          <button type="button" onClick={close} className={PRIMARY}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor={nameId} className="block text-sm font-semibold">
              University name
            </label>
            <input
              id={nameId}
              value={name}
              maxLength={200}
              onChange={(event) => setName(event.target.value)}
              className={FIELD_CLASS}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={emailId} className="block text-sm font-semibold">
              First org admin&apos;s email (optional)
            </label>
            <p className="text-xs text-muted">
              Must be an existing account with two-step sign-in turned on and no
              organisation yet; they become its org admin.
            </p>
            <input
              id={emailId}
              type="email"
              value={email}
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              className={FIELD_CLASS}
            />
          </div>
          {failed && (
            <p role="alert" className="text-sm text-danger">
              {errorText(create.error)}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim() || create.isPending}
              className={PRIMARY}
            >
              Create
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}

// Every org with its join code and member count, and Provision
function Organisations({ orgs }) {
  const [provisioning, setProvisioning] = useState(false)
  // What the last deletion removed, announced under the table
  const [deleted, setDeleted] = useState(null)
  return (
    <section aria-labelledby="orgs-heading" className={PANEL}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="orgs-heading" className="font-serif text-xl">
          Organisations
        </h2>
        <button
          type="button"
          onClick={() => setProvisioning(true)}
          className={PRIMARY}
        >
          Provision organisation
        </button>
      </div>
      {orgs.isPending && <Loading />}
      {orgs.isError && (
        <LoadError
          message="Could not load the organisations."
          onRetry={() => orgs.refetch()}
        />
      )}
      {orgs.data && (
        <TableScroll label="Organisations table">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2">
                  Name
                </th>
                <th scope="col">Type</th>
                <th scope="col">Join code</th>
                <th scope="col">Idle deletion</th>
                <th scope="col" className="text-right">
                  Members
                </th>
                <th scope="col" className="text-right">
                  <span className="sr-only">Offboarding</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {orgs.data.map((org) => (
                <tr key={org.id} className="border-b border-line">
                  <td className="py-3">{org.name}</td>
                  <td className="capitalize">{org.type}</td>
                  <td className="font-mono">{org.joinCode ?? "—"}</td>
                  <td className="py-2">
                    {org.type === "university" ? (
                      <RetentionControl org={org} />
                    ) : (
                      periodText(org.effectiveIdleDays)
                    )}
                  </td>
                  <td className="text-right">{org.memberCount}</td>
                  <td className="py-2 pl-3">
                    {org.type === "university" && (
                      <OrgActions org={org} onDeleted={setDeleted} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <p role="status" className="text-sm text-muted">
        {deleted &&
          `Deleted ${deleted.name}: ${counted(deleted.members, "member")}, ` +
            `${counted(deleted.cases, "case")} and ` +
            `${counted(deleted.attemptsOnCases, "attempt")} on them.`}
      </p>
      <ProvisionDialog
        open={provisioning}
        onClose={() => setProvisioning(false)}
      />
    </section>
  )
}

// --- Users ---

// One user with role and org selects and their own Save button; making
// an admin or org admin asks for the password when the sign-in is stale
function UserRow({ user, orgs, isMe, onReset }) {
  const place = usePlaceUser()
  const [reauth, setReauth] = useState(false)
  const [role, setRole] = useState(user.role)
  const [orgId, setOrgId] = useState(user.organization?.id ?? "")
  const changed = role !== user.role || orgId !== (user.organization?.id ?? "")
  const label = user.displayName ?? user.email
  const failed = place.isError && place.error?.code !== "REAUTH_REQUIRED"

  // Save the selected role and org
  const save = () => {
    if (place.isPending) return
    place.mutate(
      { userId: user.id, role, organizationId: orgId || null },
      {
        onError: (error) => {
          if (error.code === "REAUTH_REQUIRED") setReauth(true)
        },
      },
    )
  }

  return (
    <tr className="border-b border-line align-top">
      <td className="py-3">
        {label}
        {isMe && <span className="text-muted"> (you)</span>}
        {user.displayName && (
          <span className="block text-xs text-muted">{user.email}</span>
        )}
      </td>
      <td className="py-3">
        <label htmlFor={`role-${user.id}`} className="sr-only">
          Role of {label}
        </label>
        <select
          id={`role-${user.id}`}
          value={role}
          disabled={isMe}
          onChange={(event) => setRole(event.target.value)}
          className={`${FIELD_CLASS} max-w-36`}
        >
          {Object.entries(ROLE_LABELS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </td>
      <td className="py-3">
        <label htmlFor={`org-${user.id}`} className="sr-only">
          Organisation of {label}
        </label>
        <select
          id={`org-${user.id}`}
          value={orgId}
          disabled={isMe}
          onChange={(event) => setOrgId(event.target.value)}
          className={`${FIELD_CLASS} max-w-64`}
        >
          <option value="">No organisation</option>
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </select>
        {failed && (
          <p role="alert" className="mt-1 text-sm text-danger">
            {errorText(place.error)}
          </p>
        )}
      </td>
      <td className="py-3 pr-3">
        <div className="flex items-center gap-2">
          <span>{user.mfaEnrolled ? "On" : "Off"}</span>
          {user.mfaEnrolled && !isMe && (
            <ResetTwoStep user={user} label={label} onReset={onReset} />
          )}
        </div>
      </td>
      <td className="py-3 text-right">
        {!isMe && (
          <button
            type="button"
            aria-label={`Save ${label}`}
            disabled={!changed}
            // Not disabled while saving: that would drop the focus
            aria-disabled={place.isPending}
            onClick={save}
            className={`${SECONDARY} aria-disabled:opacity-50`}
          >
            Save
          </button>
        )}
        <PasswordDialog
          open={reauth}
          purpose={`change the role or organisation of ${label}`}
          confirmLabel="Confirm and save"
          onClose={() => setReauth(false)}
          onConfirmed={() => {
            setReauth(false)
            save()
          }}
        />
      </td>
    </tr>
  )
}

// Search by email or name, 25 to a page
function Users({ orgs }) {
  const { data: profile } = useProfile()
  const [typed, setTyped] = useState("")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [resetFor, setResetFor] = useState(null)
  const resetStatus = useRef(null)
  const users = useUsers(query, page)
  const searchId = useId()
  const pages = users.data
    ? Math.max(1, Math.ceil(users.data.total / users.data.pageSize))
    : 1

  // A reset removes the button that had focus, so move to the result
  useEffect(() => {
    if (resetFor) resetStatus.current.focus()
  }, [resetFor])

  // Search from page 1 for what was typed
  const search = (event) => {
    event.preventDefault()
    setQuery(typed.trim())
    setPage(1)
    setResetFor(null)
  }

  return (
    <section aria-labelledby="users-heading" className={PANEL}>
      <h2 id="users-heading" className="font-serif text-xl">
        Users &amp; roles
      </h2>
      <form onSubmit={search} role="search" className="flex flex-wrap gap-3">
        <label htmlFor={searchId} className="sr-only">
          Search users by email or name
        </label>
        <input
          id={searchId}
          type="search"
          value={typed}
          maxLength={100}
          placeholder="Email or name"
          onChange={(event) => setTyped(event.target.value)}
          className={`${FIELD_CLASS} max-w-80`}
        />
        <button type="submit" className={SECONDARY}>
          Search
        </button>
      </form>
      <p
        ref={resetStatus}
        tabIndex={-1}
        role="status"
        className="text-sm text-muted"
      >
        {resetFor && `Two-step sign-in was reset for ${resetFor}.`}
      </p>
      {users.isPending && <Loading />}
      {users.isError && (
        <LoadError
          message="Could not load the users."
          onRetry={() => users.refetch()}
        />
      )}
      {users.data?.users.length === 0 && (
        <p className="text-muted">Nobody matches that search.</p>
      )}
      {users.data?.users.length > 0 && (
        <TableScroll label="Users table">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2">
                  User
                </th>
                <th scope="col">Role</th>
                <th scope="col">Organisation</th>
                <th scope="col">Two-step</th>
                <th scope="col">
                  <span className="sr-only">Save</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.data.users.map((user) => (
                <UserRow
                  // Re-key on the saved values so the selects reset
                  key={`${user.id}-${user.role}-${user.organization?.id}`}
                  user={user}
                  orgs={orgs}
                  isMe={user.id === profile.id}
                  onReset={setResetFor}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      {users.data && (
        <nav
          aria-label="User pages"
          className="flex items-center justify-between text-sm"
        >
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
            className={SECONDARY}
          >
            Previous
          </button>
          <p>
            Page {page} of {pages} · {users.data.total} users
          </p>
          <button
            type="button"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
            className={SECONDARY}
          >
            Next
          </button>
        </nav>
      )}
    </section>
  )
}

// The command centre
export function AdminCentre() {
  const orgs = useOrgs()
  return (
    <section className="mx-auto w-full max-w-6xl space-y-6 p-6">
      <PageHeader
        title="Command"
        accent="Centre"
        subtitle="Organisations, users, platform counts and audit log"
      />
      <Stats />
      <Organisations orgs={orgs} />
      <Users orgs={orgs.data ?? []} />
      <ReportQueue showOrg />
      <AuditLog orgs={orgs.data ?? []} />
    </section>
  )
}
