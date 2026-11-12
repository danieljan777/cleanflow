import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Każdy plik testów tworzy własną bazę, ale role (owner, app) są wspólne dla całego serwera.
    // Równoległe ALTER ROLE na tej samej roli kończy się błędem „tuple concurrently updated”.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
