// Author:      Wajid Ali Saleem Chaudhry
// Description: Vite build config for the React client — React and
//              Tailwind plugins, the /api dev proxy, the page security
//              headers (S16) and Vitest setup.

import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import react from "@vitejs/plugin-react"
import { defineConfig, loadEnv } from "vite"
import tailwindcss from "@tailwindcss/vite"
import { pageHeaders } from "./security-headers.js"

const API_TARGET = "http://localhost:3000" // python -m app

// client/, wherever the build is started from (its .env lives here)
const CLIENT_DIR = dirname(fileURLToPath(import.meta.url))

// The page's security headers, computed from the BUILT index.html so
// the theme script's hash always matches what ships. `vite preview`
// sends them (plain http, so no upgrade-insecure-requests); the build
// writes them to dist/security-headers.json for the production host
// (Phase 7). The dev server is left alone: its hot reload needs inline
// scripts and a websocket.
function securityHeaders(supabaseUrl) {
  let outDir

  return {
    name: "security-headers",

    // Where the build writes (and preview serves) the page
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },

    // After a build: the production headers next to the page
    writeBundle() {
      if (!supabaseUrl) {
        this.warn(
          "VITE_SUPABASE_URL is not set: dist/security-headers.json " +
            "was not written",
        )
        return
      }
      const html = readFileSync(resolve(outDir, "index.html"), "utf8")
      const headers = pageHeaders({ html, supabaseUrl, https: true })
      writeFileSync(
        resolve(outDir, "security-headers.json"),
        `${JSON.stringify(headers, null, 2)}\n`,
      )
    },

    // `vite preview`: every page response gets the headers; /api
    // replies keep the API's own (stricter) ones. Like the build, it
    // only warns when the Supabase URL is missing.
    configurePreviewServer(server) {
      if (!supabaseUrl) {
        server.config.logger.warn(
          "VITE_SUPABASE_URL is not set: preview runs without the " +
            "page's security headers",
        )
        return
      }
      const html = readFileSync(resolve(outDir, "index.html"), "utf8")
      const headers = pageHeaders({ html, supabaseUrl, https: false })
      server.middlewares.use((req, res, next) => {
        if (!req.url.startsWith("/api")) {
          for (const [name, value] of Object.entries(headers)) {
            res.setHeader(name, value)
          }
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, CLIENT_DIR, "VITE_")

  return {
    plugins: [react(), tailwindcss(), securityHeaders(env.VITE_SUPABASE_URL)],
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
      // On with --coverage (CI). Floors sit just under the measured
      // level (Dec 2026) so a drop fails the build; raise them as
      // coverage grows.
      coverage: {
        provider: "v8",
        include: ["src/**/*.{js,jsx}", "security-headers.js"],
        exclude: ["src/test/**", "**/*.test.{js,jsx}"],
        reporter: ["text-summary"],
        thresholds: { statements: 93, branches: 90, functions: 90, lines: 93 },
      },
    },
  }
})
