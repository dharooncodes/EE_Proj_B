// Author:      Wajid Ali Saleem Chaudhry
// Description: Disclosure dropdown for the header menus — a button that
//              shows a panel of links/buttons. Escape, an outside click,
//              focus leaving it or a route change closes it.

import { useEffect, useId, useRef, useState } from "react"
import { useLocation } from "react-router"

// Toggle button plus the panel it opens; children get close()
export function Dropdown({ label, buttonClassName, panelLabel, children }) {
  const [open, setOpen] = useState(false)
  const [openedAt, setOpenedAt] = useState(null)
  const panelId = useId()
  const rootRef = useRef(null)
  const buttonRef = useRef(null)
  const location = useLocation()

  // Navigating anywhere closes the menu (compared during render, so no
  // effect has to set state)
  if (open && openedAt !== location.key) setOpen(false)

  // Close on Escape (focus back to the button) or a click outside
  useEffect(() => {
    if (!open) return undefined
    // Escape closes and returns focus to the toggle
    const onKey = (event) => {
      if (event.key !== "Escape") return
      // Claimed, so nothing else also acts on it
      event.preventDefault()
      setOpen(false)
      buttonRef.current?.focus()
    }
    // A press anywhere outside the menu closes it
    const onPointer = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onPointer)
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onPointer)
    }
  }, [open])

  // Flip open/closed, remembering which page it was opened on
  const toggle = () => {
    setOpenedAt(location.key)
    setOpen((was) => !was)
  }

  // Tabbing out of the menu (focus lands outside it) closes it
  const onBlur = (event) => {
    if (!rootRef.current?.contains(event.relatedTarget)) setOpen(false)
  }

  return (
    <div ref={rootRef} onBlur={onBlur} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggle}
        className={buttonClassName}
      >
        {label}
      </button>
      <div
        id={panelId}
        role="group"
        aria-label={panelLabel}
        hidden={!open}
        className="absolute right-0 top-full z-40 mt-2 w-64 rounded-xl
          border border-line-strong bg-panel p-2 shadow-2xl
          shadow-black/40"
      >
        {children}
      </div>
    </div>
  )
}

// Shared look for a link or button row inside a dropdown panel
export const MENU_ITEM =
  "flex w-full items-center justify-between gap-2 rounded-lg px-3 " +
  "py-2.5 text-left text-ink transition hover:bg-field " +
  "aria-[current=page]:text-accent"
