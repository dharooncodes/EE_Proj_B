// Author:      Wajid Ali Saleem Chaudhry
// Description: The university admin's portal — member counts, the
//              join code (copy, rotate), the member list (author or
//              player, remove), its class leaderboard switch and its
//              retention period. Staff only; loaded on demand.

import { useState } from "react"
import { Link } from "react-router"
import { TableScroll } from "../components/TableScroll.jsx"
import { useProfile } from "../auth/profile.js"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { LoadError, Loading } from "../components/Loading.jsx"
import { PageHeader } from "../components/PageHeader.jsx"
import { Switch } from "../components/Switch.jsx"
import { errorText } from "../lib/errors.js"
import { periodText } from "../lib/retention.js"
import { ROLE_LABELS } from "../lib/roles.js"
import { ReportQueue } from "../reports/ReportQueue.jsx"
import {
  useMembers,
  useOwnOrg,
  useRemoveMember,
  useRotateCode,
  useSetLeaderboard,
  useSetMemberRole,
} from "./orgApi.js"

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })
const PANEL = "space-y-4 rounded-xl border border-line bg-panel p-6"
const BUTTON =
  "rounded-lg border px-3 py-1.5 text-xs font-bold uppercase " +
  "tracking-widest disabled:opacity-50"

// Roles an org admin may hand out
const GRANTABLE = ["player", "author"]

// Member counts by role, as small tiles
function Counts({ org }) {
  const tiles = [
    ["Members", org.memberCount],
    ["Authors", org.roleCounts.author ?? 0],
    ["Players", org.roleCounts.player ?? 0],
  ]
  return (
    <dl className="grid grid-cols-3 gap-4">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded-xl border border-line bg-panel p-4">
          <dt className="text-xs uppercase tracking-wider text-muted">
            {label}
          </dt>
          <dd className="font-mono text-2xl font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

// The join code with Copy and Rotate (after confirming)
function JoinCode({ org }) {
  const rotate = useRotateCode()
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState(false)

  // Put the code on the clipboard and say so briefly
  const copy = async () => {
    await navigator.clipboard.writeText(org.joinCode)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section aria-labelledby="code-heading" className={PANEL}>
      <h2 id="code-heading" className="font-serif text-xl">
        Join code
      </h2>
      <p className="text-sm text-muted">
        Students enter this on their profile to see your organisation&apos;s own
        cases. Rotate it if it has been shared too widely.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-mono text-3xl tracking-widest">{org.joinCode}</p>
        <button
          type="button"
          onClick={copy}
          className={`${BUTTON} border-line hover:text-accent`}
        >
          Copy
        </button>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={rotate.isPending}
          className={`${BUTTON} border-danger text-danger`}
        >
          Rotate code
        </button>
        <p role="status" className="text-sm text-muted">
          {copied && "Copied."}
          {rotate.isSuccess && "New code ready."}
        </p>
      </div>
      {org.joinCodeRotatedAt && (
        <p className="text-xs text-muted">
          Last changed {DATE.format(new Date(org.joinCodeRotatedAt))}
        </p>
      )}
      {rotate.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(rotate.error)}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title="Rotate the join code?"
        confirmLabel="Rotate"
        onConfirm={() => {
          setConfirming(false)
          rotate.mutate()
        }}
        onCancel={() => setConfirming(false)}
      >
        The current code stops working straight away. Members who have already
        joined stay members.
      </ConfirmDialog>
    </section>
  )
}

// One member: name, email, role (changeable for players and authors
// other than yourself), joined date, Remove
function MemberRow({ member, isMe, onRemove }) {
  const setRole = useSetMemberRole()
  const manageable = !isMe && GRANTABLE.includes(member.role)
  const selectId = `role-${member.id}`

  return (
    <tr className="border-b border-line align-top">
      <td className="py-3">
        {member.name}
        {isMe && <span className="text-muted"> (you)</span>}
        <span className="block text-xs text-muted">{member.email}</span>
      </td>
      <td className="py-3">
        {manageable ? (
          <>
            <label htmlFor={selectId} className="sr-only">
              Role of {member.name}
            </label>
            <select
              id={selectId}
              value={member.role}
              disabled={setRole.isPending}
              onChange={(event) =>
                setRole.mutate({ userId: member.id, role: event.target.value })
              }
              className={`${FIELD_CLASS} max-w-36`}
            >
              {GRANTABLE.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </select>
          </>
        ) : (
          ROLE_LABELS[member.role]
        )}
        {setRole.isError && (
          <p role="alert" className="mt-1 text-sm text-danger">
            {errorText(setRole.error)}
          </p>
        )}
      </td>
      <td className="py-3 text-muted">
        {member.joinedAt ? DATE.format(new Date(member.joinedAt)) : "—"}
      </td>
      <td className="py-3 text-right">
        {manageable && (
          <button
            type="button"
            onClick={() => onRemove(member)}
            aria-label={`Remove ${member.name}`}
            className={`${BUTTON} border-line hover:text-danger`}
          >
            Remove
          </button>
        )}
      </td>
    </tr>
  )
}

// Everyone in the org, with removal behind a confirmation
function Members() {
  const members = useMembers()
  const remove = useRemoveMember()
  const { data: profile } = useProfile()
  const [removing, setRemoving] = useState(null)

  return (
    <section aria-labelledby="members-heading" className={PANEL}>
      <h2 id="members-heading" className="font-serif text-xl">
        Members
      </h2>
      {members.isPending && <Loading />}
      {members.isError && (
        <LoadError
          message="Could not load the members."
          onRetry={() => members.refetch()}
        />
      )}
      {remove.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(remove.error)}
        </p>
      )}
      {members.data && (
        <TableScroll label="Members table">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-2">
                  Member
                </th>
                <th scope="col">Role</th>
                <th scope="col">Joined</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {members.data.map((member) => (
                <MemberRow
                  key={member.id}
                  member={member}
                  isMe={member.id === profile.id}
                  onRemove={setRemoving}
                />
              ))}
            </tbody>
          </table>
        </TableScroll>
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${removing?.name ?? ""}?`}
        confirmLabel="Remove"
        onConfirm={() => {
          remove.mutate(removing.id)
          setRemoving(null)
        }}
        onCancel={() => setRemoving(null)}
      >
        They lose access to your organisation&apos;s own cases (and stop being
        an author). They keep their account and history.
      </ConfirmDialog>
    </section>
  )
}

// The university's own leaderboard, off until its admin turns it on
function ClassLeaderboard({ org }) {
  const save = useSetLeaderboard()
  return (
    <section aria-labelledby="board-heading" className={PANEL}>
      <h2 id="board-heading" className="font-serif text-xl">
        Leaderboard
      </h2>
      <Switch
        id="class-board"
        label="Class leaderboard"
        help={
          "Students who choose to appear are ranked by points under " +
          "generated names. Only your university's members can see it."
        }
        on={org.leaderboardEnabled}
        onChange={(enabled) => save.mutate(enabled)}
        busy={save.isPending}
      />
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          Not saved: {errorText(save.error)}
        </p>
      )}
    </section>
  )
}

// The university's idle-account deletion period, read-only (H7)
function Retention({ org }) {
  return (
    <section aria-labelledby="retention-heading" className={PANEL}>
      <h2 id="retention-heading" className="font-serif text-xl">
        Data retention
      </h2>
      <p className="text-sm">
        Members&apos; accounts are deleted after{" "}
        {periodText(org.effectiveIdleDays)} without activity, with an email
        warning first.
      </p>
      <p className="text-xs text-muted">
        To change this period, contact the Diagnosis Unknown team.
      </p>
    </section>
  )
}

// Asks a university admin without two-step sign-in to set it up (M4);
// advice only, so it stays until they do
function TwoStepCallout() {
  const { data: profile } = useProfile()
  // Only org admins reach this page (ORG_ADMIN_ROLES)
  if (!profile || profile.mfaEnrolled) return null
  return (
    <p
      role="note"
      className="rounded-xl border border-line-strong bg-panel p-4 text-sm"
    >
      Your account can manage your students&apos; accounts.{" "}
      <Link
        to="/profile#two-step"
        className="font-semibold text-accent underline"
      >
        Set up two-step sign-in
      </Link>{" "}
      to protect them.
    </p>
  )
}

// The partner portal
export function OrgPortal() {
  const org = useOwnOrg()
  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 p-6">
      <PageHeader
        title="Partner"
        accent="Portal"
        subtitle={org.data?.name ?? "Your university"}
      />
      <TwoStepCallout />
      {org.isPending && <Loading />}
      {org.isError && (
        <LoadError
          message="Could not load your organisation."
          onRetry={() => org.refetch()}
        />
      )}
      {org.data && (
        <>
          <Counts org={org.data} />
          <JoinCode org={org.data} />
          <Members />
          <ClassLeaderboard org={org.data} />
          <Retention org={org.data} />
          <ReportQueue />
        </>
      )}
    </section>
  )
}
