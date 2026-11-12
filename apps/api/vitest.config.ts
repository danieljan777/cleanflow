import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// Vitest transpiluje przez esbuild, który nie emituje metadanych dekoratorów.
// NestJS ich potrzebuje do wstrzykiwania zależności – dlatego SWC.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    include: ["src/**/*.test.ts", "test/**/*.test.ts"],
    testTimeout: 15_000,
  },
});
