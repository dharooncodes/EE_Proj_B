// Author:      Wajid Ali Saleem Chaudhry
// Description: Vite build config for the React client — React and
//              Tailwind plugins, the /api dev proxy and Vitest setup.

import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import tailwindcss from "@tailwindcss/vite"

const API_TARGET = "http://localhost:3000" // python -m app

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // Same-origin /api in dev, so the browser needs no CORS until the
    // API sets its own policy (Phase 6)
    proxy: {
      "/api": {
        target: API_TARGET,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.jsx"],
    clearMocks: true,
  },
})
