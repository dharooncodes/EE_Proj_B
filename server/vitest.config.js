// Author:      Wajid Ali Saleem Chaudhry
// Description: Vitest config — `npm test` fails unless the pure game
//              logic in src/domain keeps 100% coverage (Phase 2).

import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    coverage: {
      provider: "v8",
      include: ["src/domain/**"],
      reporter: ["text"],
      // Every branch of the scoring/move/status rules must be tested
      thresholds: { 100: true },
    },
  },
})
