// Author:      Wajid Ali Saleem Chaudhry
// Description: Keeps the keyboard's place (WCAG 2.4.3). A focused
//              button that disables or removes itself drops focus to
//              the top of the page. A removed one hands focus to the
//              nearest group around it; a disabled one gets it back if
//              it re-enables soon (a save in flight), else the same.

import { useEffect } from "react"

// What counts as a place worth landing on
const GROUPS =
  "tr,li,fieldset,form,section,aside,dialog[open],[role=group],main"

// How long a control may stay disabled before focus moves on, in ms
export const BUSY_WAIT = 1000

// An element and everything around it, nearest first
function withAncestors(element) {
  const chain = []
  for (let node = element; node; node = node.parentElement) chain.push(node)
  return chain
}

// True while nothing else has taken focus from element
function focusIsFree(element) {
  const active = document.activeElement
  return !active || active === document.body || active === element
}

// Focus the nearest group still on the page around chain's element
function focusGroup(chain) {
  const target = chain.find((node) => node.isConnected && node.matches(GROUPS))
  // An open dialog looks after focus itself
  const dialog = document.querySelector("dialog[open]")
  if (!target || (dialog && !dialog.contains(target))) return
  if (!target.hasAttribute("tabindex")) {
    target.setAttribute("tabindex", "-1")
  }
  target.focus({ preventScroll: true })
}

// Run once by the page frame
export function useFocusRescue() {
  useEffect(() => {
    // The last focused element, with the ancestors it had then
    let last = null
    // Set while that element is disabled and may yet come back
    let timer = null

    // Drop what was being watched
    const forget = () => {
      clearTimeout(timer)
      timer = null
      last = null
    }

    // Remember where focus is
    const remember = (event) => {
      forget()
      last = withAncestors(event.target)
    }

    // A press elsewhere means the user has left that control
    const pressed = (event) => {
      if (last && !last[0].contains(event.target)) forget()
    }

    // Give up on the element and move to its group
    const moveOn = () => {
      const chain = last
      forget()
      if (chain && focusIsFree(chain[0])) focusGroup(chain)
    }

    // After a change, act if the element can no longer hold focus
    const rescue = () => {
      const element = last?.[0]
      if (!element) return
      if (!element.isConnected) {
        moveOn()
        return
      }
      if (element.matches(":disabled")) {
        timer ??= setTimeout(moveOn, BUSY_WAIT)
        return
      }
      if (timer === null) return
      // Usable again in time: hand focus back
      clearTimeout(timer)
      timer = null
      if (focusIsFree(element)) element.focus({ preventScroll: true })
    }

    const observer = new MutationObserver(rescue)
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["disabled"],
    })
    document.addEventListener("focusin", remember)
    document.addEventListener("pointerdown", pressed)
    return () => {
      forget()
      observer.disconnect()
      document.removeEventListener("focusin", remember)
      document.removeEventListener("pointerdown", pressed)
    }
  }, [])
}
