// Author:      Wajid Ali Saleem Chaudhry
// Description: Client entry point — mounts the React app into
//              #root and loads the self-hosted fonts and
//              the global stylesheet.

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "@fontsource-variable/playfair-display/wght.css"
import "@fontsource-variable/dm-sans/wght.css"
import "@fontsource/dm-mono/400.css"
import "@fontsource/dm-mono/500.css"
import "./index.css"
import App from "./App.jsx"

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
