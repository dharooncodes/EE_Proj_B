// Author:      Wajid Ali Saleem Chaudhry
// Description: Tests that the consultant popup can be dismissed from
//              the keyboard without moving focus (compliance M3).

import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router"
import { describe, expect, it, vi } from "vitest"
import { Dropdown } from "../components/Dropdown.jsx"
import { ConsultPopup } from "./ConsultPopup.jsx"

const CONSULT = { label: "Consult Dr. Rivera", resultBody: "Check again." }

describe("ConsultPopup", () => {
  // The region is there first, so the advice is announced (4.1.3)
  it("fills a status region already on the page", () => {
    const { rerender } = render(<ConsultPopup consult={null} />)
    const region = screen.getByRole("status")
    expect(region).toBeEmptyDOMElement()
    rerender(<ConsultPopup consult={CONSULT} onDismiss={() => {}} />)
    expect(screen.getByRole("status")).toBe(region)
    expect(region).toHaveTextContent("Check again.")
  })

  // Escape dismisses it; other keys don't
  it("closes on Escape", async () => {
    const onDismiss = vi.fn()
    render(<ConsultPopup consult={CONSULT} onDismiss={onDismiss} />)
    await userEvent.keyboard("a")
    expect(onDismiss).not.toHaveBeenCalled()
    await userEvent.keyboard("{Escape}")
    expect(onDismiss).toHaveBeenCalledOnce()
  })

  // Escape in an open dialog is left to the dialog
  it("ignores Escape while a dialog is open", async () => {
    const onDismiss = vi.fn()
    render(
      <>
        <dialog open aria-label="Other" />
        <ConsultPopup consult={CONSULT} onDismiss={onDismiss} />
      </>,
    )
    await userEvent.keyboard("{Escape}")
    expect(onDismiss).not.toHaveBeenCalled()
  })

  // A header menu opened over the advice takes the first Escape
  it("leaves Escape to a menu opened after it", async () => {
    const onDismiss = vi.fn()
    render(
      <MemoryRouter>
        <Dropdown label="Menu" panelLabel="Links">
          {() => null}
        </Dropdown>
        <ConsultPopup consult={CONSULT} onDismiss={onDismiss} />
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByRole("button", { name: "Menu" }))
    await userEvent.keyboard("{Escape}")
    expect(onDismiss).not.toHaveBeenCalled()
    await userEvent.keyboard("{Escape}")
    expect(onDismiss).toHaveBeenCalledOnce()
  })
})
