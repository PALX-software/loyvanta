import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["test/setup.ts"],
    // Tests share one database, so run files one after another.
    fileParallelism: false,
    hookTimeout: 30000,
  },
});
