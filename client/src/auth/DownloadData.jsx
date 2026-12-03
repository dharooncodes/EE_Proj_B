// Author:      Wajid Ali Saleem Chaudhry
// Description: "Download my data" on the profile page (H1) — fetches
//              GET /me/export and saves it as a JSON file.

import { useState } from "react"
import { api } from "../lib/api.js"
import { exportFileName, saveBlob } from "../lib/download.js"
import { errorText } from "../lib/errors.js"

const PANEL = "space-y-4 rounded-2xl border border-line bg-panel p-6"

const BUTTON =
  "rounded-lg bg-accent px-4 py-2 text-sm font-bold uppercase " +
  "tracking-widest text-on-accent disabled:opacity-50"

// Explains what the export holds and downloads it on request
export function DownloadData() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [done, setDone] = useState(false)

  // Fetch the export and save it; errors are shown under the button
  const download = async () => {
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      const blob = await api("/me/export", { as: "blob" })
      saveBlob(blob, exportFileName())
      setDone(true)
    } catch (failure) {
      setError(errorText(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby="data-heading" className={PANEL}>
      <h2 id="data-heading" className="font-serif text-2xl font-bold">
        Your data
      </h2>
      <p className="text-sm text-muted">
        Download a copy of everything we store about you: your profile and
        picture, case attempts, moves, answers, notes and questions, and changes
        to your role or university, and each time you accepted our terms.
        It&apos;s a JSON file you can keep or take to another service.
      </p>
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className={BUTTON}
      >
        {busy ? "Preparing…" : "Download my data"}
      </button>
      {/* Polite status so screen readers hear the result */}
      <p role="status" className="text-sm text-muted">
        {done && "Your data has been downloaded."}
      </p>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
