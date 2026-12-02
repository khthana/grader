import { defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

// Tests against a real Piston engine (PISTON_URL, default the Compose engine
// on loopback) — not part of `npm test`. Run: `npm run test:piston`.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.piston.test.ts"],
    testTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
})
