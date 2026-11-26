// Author:      Wajid Ali Saleem Chaudhry
// Description: Client entry point — loads the self-hosted fonts and
//              the global stylesheet, applies this device's cached
//              display settings, then mounts the React app into #root.

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource-variable/playfair-display/wght.css"
import "@fontsource-variable/dm-sans/wght.css"
import "@fontsource/dm-mono/400.css"
import "@fontsource/dm-mono/500.css"
// Font sets offered in Settings; a face only downloads once it's used
import "@fontsource-variable/space-grotesk/wght.css"
import "@fontsource-variable/inter/wght.css"
import "@fontsource/atkinson-hyperlegible/400.css"
import "@fontsource/atkinson-hyperlegible/700.css"
import "@fontsource-variable/lexend/wght.css"
import "./index.css"
import App from "./App.jsx"
import { applySettings, readCachedSettings } from "./theme/uiSettings.js"

// Before the first paint, so a chosen font doesn't flash in
applySettings(readCachedSettings())

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
