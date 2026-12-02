import { configDefaults, defineConfig } from "vitest/config"
import { fileURLToPath } from "node:url"

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.test.ts"],
    // Needs a real Piston engine — `npm run test:piston`.
    exclude: [...configDefaults.exclude, "src/**/*.piston.test.ts"],
    // No test reaches a real Verifier (one may run on the default port): a closed
    // port answers at once, so the httpVerifier is simply "unreachable" (#179).
    env: { VERIFIER_URL: "http://127.0.0.1:1" },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
})
