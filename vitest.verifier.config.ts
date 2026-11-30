import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

// The Verifier docker test (#141) — needs Docker and the `grader-verifier`
// image, so it is not part of `npm test`. Run: `npm run test:verifier`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["verifier/**/*.test.ts"],
    testTimeout: 180_000,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
})
