// Author:      Wajid Ali Saleem Chaudhry
// Description: ESLint config for the Playwright browser tests: Node
//              globals, plus browser ones in specs (page.evaluate).

import js from "@eslint/js"
import globals from "globals"
import { defineConfig, globalIgnores } from "eslint/config"

export default defineConfig([
  globalIgnores(["playwright-report", "test-results", ".auth"]),
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
  {
    // page.evaluate() callbacks in the specs run inside the browser
    files: ["**/*.spec.js"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
])
