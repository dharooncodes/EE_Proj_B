// Author:      Wajid Ali Saleem Chaudhry
// Description: Profile picture section — upload a photo (shrunk to a
//              small square in the browser first) or go back to
//              initials.

import { useEffect, useId, useRef, useState } from "react"
import { Avatar } from "../components/Avatar.jsx"
import { errorText } from "../lib/errors.js"
import {
  ACCEPTED_TYPES,
  AvatarError,
  shrinkToSquare,
} from "../lib/avatarImage.js"
import { useRemoveAvatar, useUploadAvatar } from "./profile.js"

const PANEL = "space-y-4 rounded-2xl border border-line bg-panel p-6"

// Photo preview, Upload and Use initials
export function ProfilePicture({ profile }) {
  const upload = useUploadAvatar()
  const remove = useRemoveAvatar()
  const inputId = useId()
  const [preparing, setPreparing] = useState(false)
  const [problem, setProblem] = useState(null)
  const busy = preparing || upload.isPending || remove.isPending

  // Shrinking takes a moment. If another user signs in meanwhile this
  // page is unmounted, and the photo must not go to their account.
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Shrink the chosen photo, then upload it
  const choose = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = "" // choosing the same file again still fires
    if (!file) return
    setProblem(null)
    setPreparing(true)
    try {
      const photo = await shrinkToSquare(file)
      if (mounted.current) upload.mutate(photo)
    } catch (error) {
      setProblem(
        error instanceof AvatarError
          ? error.message
          : "That picture couldn't be prepared.",
      )
    } finally {
      setPreparing(false)
    }
  }

  const failure = problem ?? (upload.isError && errorText(upload.error))

  return (
    <section aria-labelledby="picture-heading" className={PANEL}>
      <h2 id="picture-heading" className="font-serif text-2xl font-bold">
        Profile picture
      </h2>
      <div className="flex flex-wrap items-center gap-6">
        <Avatar
          profile={profile}
          className="h-24 w-24 border-2 border-accent-2 text-3xl"
        />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap gap-3">
            {/* The label is the button; the real input stays in the tab
                order (visually hidden) so keyboards can reach it */}
            <label
              htmlFor={inputId}
              className={`cursor-pointer rounded-lg bg-accent px-4 py-2.5
                text-sm font-bold uppercase tracking-widest text-on-accent
                has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring
                ${busy ? "pointer-events-none opacity-50" : ""}`}
            >
              {preparing || upload.isPending ? "Uploading…" : "Upload photo"}
              <input
                id={inputId}
                type="file"
                accept={ACCEPTED_TYPES.join(",")}
                disabled={busy}
                onChange={choose}
                className="sr-only"
              />
            </label>
            {profile.avatarUpdatedAt && (
              <button
                type="button"
                onClick={() => remove.mutate()}
                disabled={busy}
                className="rounded-lg border border-line-strong px-4 py-2.5
                  text-sm font-bold uppercase tracking-widest text-ink-2
                  hover:border-accent disabled:opacity-50"
              >
                Use initials
              </button>
            )}
          </div>
          <p className="text-sm text-muted">
            PNG, JPEG or WebP. We crop it to a square and shrink it before it
            leaves your device.
          </p>
          <p role="status" className="sr-only">
            {upload.isSuccess && "Picture saved."}
            {remove.isSuccess && "Picture removed."}
          </p>
          {failure && (
            <p role="alert" className="text-sm text-danger">
              {failure}
            </p>
          )}
          {remove.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorText(remove.error)}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
