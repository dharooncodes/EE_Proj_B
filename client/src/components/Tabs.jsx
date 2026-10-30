// Author:      Wajid Ali Saleem Chaudhry
// Description: Accessible tabs (WAI-ARIA pattern) — arrow keys move
//              between tabs, only the selected tab is in the tab order,
//              and hidden panels keep their state.

import { useId, useRef, useState } from "react"

// tabs = [{ id, label, content }]; label = accessible name of the set
export function Tabs({ tabs, label }) {
  const [selected, setSelected] = useState(tabs[0].id)
  const buttons = useRef({})
  const baseId = useId()
  // Id of a tab button (its panel points back at it)
  const tabId = (id) => `${baseId}-tab-${id}`
  // Id of the panel a tab controls
  const panelId = (id) => `${baseId}-panel-${id}`

  // Left/Right/Home/End pick a tab and move focus to it
  const onKeyDown = (event) => {
    const index = tabs.findIndex((tab) => tab.id === selected)
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    const id = tabs[next].id
    setSelected(id)
    buttons.current[id]?.focus()
  }

  return (
    <div>
      <div
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className="mb-4 flex border-b border-line"
      >
        {tabs.map((tab) => {
          const isSelected = tab.id === selected
          return (
            <button
              key={tab.id}
              ref={(el) => {
                buttons.current[tab.id] = el
              }}
              type="button"
              role="tab"
              id={tabId(tab.id)}
              aria-selected={isSelected}
              aria-controls={panelId(tab.id)}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setSelected(tab.id)}
              className={`border-b-2 px-4 py-2 text-sm font-semibold
                uppercase tracking-wider transition-colors ${
                  isSelected
                    ? "border-accent-2 text-accent-2"
                    : "border-transparent text-muted hover:text-ink"
                }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>
      {/* Every panel stays mounted (inactive ones hidden), so work in
          progress — a half-written note — survives switching tabs */}
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={panelId(tab.id)}
          aria-labelledby={tabId(tab.id)}
          hidden={tab.id !== selected}
          tabIndex={0}
        >
          {tab.content}
        </div>
      ))}
    </div>
  )
}
