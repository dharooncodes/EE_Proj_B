// Author:      Wajid Ali Saleem Chaudhry
// Description: Client entry point — mounts the React app into
//              #root and loads the global stylesheet.

import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import "./index.css"
import App from "./App.jsx"

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
