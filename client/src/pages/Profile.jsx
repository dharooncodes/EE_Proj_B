// Author:      Wajid Ali Saleem Chaudhry
// Description: The caller's profile — picture, display name, pronouns,
//              password, two-step sign-in, role, joining or leaving a
//              university with its join code, and deleting the account.

import { useId, useState } from "react"
import {
  useJoinOrg,
  useLeaveOrg,
  useProfile,
  useUpdateProfile,
} from "../auth/profile.js"
import { ChangePassword } from "../auth/ChangePassword.jsx"
import { DeleteAccount } from "../auth/DeleteAccount.jsx"
import { DownloadData } from "../auth/DownloadData.jsx"
import { ProfilePicture } from "../auth/ProfilePicture.jsx"
import { PronounsForm } from "../auth/PronounsForm.jsx"
import { TwoStepSection } from "../auth/TwoStepSection.jsx"
import { ConfirmDialog } from "../components/ConfirmDialog.jsx"
import { FIELD_CLASS } from "../components/fieldStyle.js"
import { PageHeader } from "../components/PageHeader.jsx"
import { errorText } from "../lib/errors.js"
import { ROLE_LABELS } from "../lib/roles.js"

const BUTTON =
  "rounded-lg bg-accent px-4 py-2 text-sm font-bold uppercase " +
  "tracking-widest text-on-accent disabled:opacity-50"

const PANEL = "space-y-4 rounded-2xl border border-line bg-panel p-6"

// Name shown in member lists; blank falls back to the email
function DisplayNameForm({ profile }) {
  const update = useUpdateProfile()
  const [name, setName] = useState(profile.displayName ?? "")
  const inputId = useId()

  // Save the trimmed name (blank clears it)
  const submit = (event) => {
    event.preventDefault()
    update.mutate(name.trim())
  }

  return (
    <form onSubmit={submit} className={PANEL}>
      <h2 className="font-serif text-2xl font-bold">Display name</h2>
      <p className="text-sm text-muted">
        Shown to your university and reviewers. Leave it blank to show your
        email instead.
      </p>
      <label htmlFor={inputId} className="sr-only">
        Display name
      </label>
      <input
        id={inputId}
        value={name}
        maxLength={80}
        autoComplete="name"
        onChange={(event) => setName(event.target.value)}
        className={FIELD_CLASS}
      />
      <div className="flex items-center gap-4">
        <button type="submit" disabled={update.isPending} className={BUTTON}>
          Save
        </button>
        <p role="status" className="text-sm text-muted">
          {update.isSuccess && "Saved."}
        </p>
      </div>
      {update.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(update.error)}
        </p>
      )}
    </form>
  )
}

// Join form for a player with no university
function JoinForm() {
  const join = useJoinOrg()
  const [code, setCode] = useState("")
  const inputId = useId()

  // Send the code as typed; the server tidies it up
  const submit = (event) => {
    event.preventDefault()
    if (code.trim()) join.mutate(code)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-muted">
        Your university gives you a join code. Joining shows you its own cases
        as well as the public library.
      </p>
      <label htmlFor={inputId} className="block text-sm font-semibold">
        Join code
      </label>
      <div className="flex flex-wrap gap-3">
        <input
          id={inputId}
          value={code}
          placeholder="XXXX-XXXX"
          maxLength={20}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setCode(event.target.value)}
          className={`${FIELD_CLASS} max-w-48 font-mono uppercase`}
        />
        <button type="submit" disabled={join.isPending} className={BUTTON}>
          Join
        </button>
      </div>
      {join.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(join.error)}
          {join.error?.code === "INVALID_CODE" &&
            " Ask your university for the current code."}
        </p>
      )}
    </form>
  )
}

// Membership of a university, with Leave for players
function Membership({ profile }) {
  const leave = useLeaveOrg()
  const [confirming, setConfirming] = useState(false)
  const org = profile.organization

  // Leave, closing the dialog whatever happens
  const confirmLeave = () => {
    setConfirming(false)
    leave.mutate()
  }

  if (profile.role !== "player") {
    return (
      <p className="text-sm">
        You work for <strong>{org.name}</strong>. Your organisation is managed
        by an admin.
      </p>
    )
  }
  return (
    <div className="space-y-4">
      <p className="text-sm">
        You&apos;re a member of <strong>{org.name}</strong> and can play its own
        cases.
      </p>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        disabled={leave.isPending}
        className="rounded-lg border border-danger px-4 py-2 text-sm
          font-semibold uppercase tracking-wider text-danger
          disabled:opacity-50"
      >
        Leave {org.name}
      </button>
      {leave.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorText(leave.error)}
        </p>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Leave ${org.name}?`}
        confirmLabel="Leave"
        onConfirm={confirmLeave}
        onCancel={() => setConfirming(false)}
      >
        You&apos;ll no longer see its own cases. Your past attempts stay in your
        history. You can join again with a current code.
      </ConfirmDialog>
    </div>
  )
}

// Profile page: who you are, how you sign in, and which university
// you belong to
export function Profile() {
  const { data: profile } = useProfile()

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6 p-6">
      <PageHeader
        title="Your"
        accent="Profile"
        subtitle={`${profile.email} · ${ROLE_LABELS[profile.role]}`}
      />
      <ProfilePicture profile={profile} />
      <DisplayNameForm profile={profile} />
      <PronounsForm profile={profile} />
      <ChangePassword profile={profile} />
      <TwoStepSection profile={profile} />
      <section className={PANEL} aria-labelledby="org-heading">
        <h2 id="org-heading" className="font-serif text-2xl font-bold">
          University
        </h2>
        {profile.organization ? <Membership profile={profile} /> : <JoinForm />}
      </section>
      <DownloadData />
      <DeleteAccount profile={profile} />
    </section>
  )
}
