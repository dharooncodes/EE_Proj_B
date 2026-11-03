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
    // Same-origin /api, as in production, so the API needs no CORS at
    // all. xfwd passes the browser's IP on (X-Forwarded-For) so the
    // API's per-IP rate limit sees real clients, not the proxy (S16).
    // `vite preview` reuses this proxy.
    proxy: {
      "/api": {
        target: API_TARGET,
        rewrite: (path) => path.replace(/^\/api/, ""),
        xfwd: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.jsx"],
    clearMocks: true,
  },
})
