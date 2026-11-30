// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests that focus is not lost when the focused control
//              disables or removes itself (compliance M3).

import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it } from "vitest"
import { BUSY_WAIT, useFocusRescue } from "./useFocusRescue.js"

// A group with buttons that disable themselves (for good, or until
// the "saved" promise settles) and one that removes itself
function Harness({ saved = new Promise(() => {}) }) {
  useFocusRescue()
  const [used, setUsed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState(false)
  return (
    <main>
      <section aria-label="Tools">
        <button type="button" disabled={used} onClick={() => setUsed(true)}>
          Use
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            saved.then(() => setBusy(false))
          }}
        >
          Save
        </button>
        {!gone && (
          <button type="button" onClick={() => setGone(true)}>
            Remove
          </button>
        )}
        <button type="button">Stays</button>
      </section>
    </main>
  )
}

// The group around the buttons, and a button by name
const group = () => screen.getByRole("region", { name: "Tools" })
const button = (name) => screen.getByRole("button", { name })

// Long enough for a button still disabled to be given up on
const pastTheWait = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, BUSY_WAIT + 100)))

describe("useFocusRescue", () => {
  // A removed button hands focus to its group straight away
  it("keeps the place when a button is removed", async () => {
    render(<Harness />)
    await userEvent.click(button("Remove"))
    await waitFor(() => expect(group()).toHaveFocus())
  })

  // One that stays disabled does too, after the wait
  it("keeps the place when a button stays disabled", async () => {
    render(<Harness />)
    await userEvent.click(button("Use"))
    await pastTheWait()
    expect(group()).toHaveFocus()
  })

  // A save that finishes quickly leaves focus on its button. Chrome
  // blurs a disabled button and jsdom doesn't, so blur it here.
  it("returns focus to a button that re-enables", async () => {
    const { promise, resolve } = Promise.withResolvers()
    render(<Harness saved={promise} />)
    const save = button("Save")
    await userEvent.click(save)
    act(() => document.activeElement.blur())
    await act(async () => resolve())
    await waitFor(() => expect(save).toHaveFocus())
    await pastTheWait()
    expect(save).toHaveFocus()
  })

  // A button that stays usable keeps focus
  it("leaves working controls alone", async () => {
    render(<Harness />)
    await userEvent.click(button("Stays"))
    await userEvent.click(button("Stays"))
    expect(button("Stays")).toHaveFocus()
  })

  // Focus the user has moved elsewhere is not pulled back
  it("does not take focus from another control", async () => {
    render(<Harness />)
    await userEvent.click(button("Use"))
    act(() => button("Stays").focus())
    await pastTheWait()
    expect(button("Stays")).toHaveFocus()
  })

  // An open dialog is left to manage focus
  it("stays out of the way of an open dialog", async () => {
    render(
      <>
        <Harness />
        <dialog open aria-label="Other" />
      </>,
    )
    await userEvent.click(button("Remove"))
    await pastTheWait()
    expect(group()).not.toHaveFocus()
  })
})
