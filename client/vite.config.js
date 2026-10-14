// Author:      Wajid Ali Saleem Chaudhry
// Description: Vite build config for the React client — React and
//              Tailwind plugins.

import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import tailwindcss from "@tailwindcss/vite"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
})
