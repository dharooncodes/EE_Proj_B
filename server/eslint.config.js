// Author:      Wajid Ali Saleem Chaudhry
// Description: ESLint config for the API server — Node globals and
//              ESLint's recommended rules.

import js from "@eslint/js"
import { defineConfig } from "eslint/config"
import globals from "globals"

export default defineConfig([
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      // Allow intentionally unused args like _req in route handlers
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    },
  },
])
