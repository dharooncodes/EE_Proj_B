// Author:      Wajid Ali Saleem Chaudhry
// Description: ESLint config for the React client — browser globals,
//              React hooks, fast-refresh and accessibility rules, and
//              a ban on raw HTML (S16, S22).

import js from "@eslint/js"
import jsxA11y from "eslint-plugin-jsx-a11y-x"
import globals from "globals"
import reactHooks from "eslint-plugin-react-hooks"
import reactRefresh from "eslint-plugin-react-refresh"
import { defineConfig, globalIgnores } from "eslint/config"

export default defineConfig([
  globalIgnores(["dist"]),
  {
    files: ["**/*.{js,jsx}"],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
      jsxA11y.configs.recommended,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      // S16/S22: case and note text is never treated as HTML, so the
      // page's CSP needs no 'unsafe-inline' and stored text can't run
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "Render text as React children, never as raw HTML.",
        },
        {
          selector:
            "AssignmentExpression[left.property.name=/^(inner|outer)HTML$/]",
          message: "Set textContent or render with React instead.",
        },
      ],
    },
  },
  {
    // Build tooling runs in Node, not the browser
    files: ["vite.config.js", "security-headers*.js"],
    languageOptions: { globals: globals.node },
  },
])
