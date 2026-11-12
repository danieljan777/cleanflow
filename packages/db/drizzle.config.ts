import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  // Cały schemat w jednym pliku: loader drizzle-kit nie mapuje importów „./x.js” na „./x.ts”.
  schema: "./src/schema.ts",
  // DRIZZLE_OUT pozwala testowi sprawdzić rozbieżność schematu na kopii katalogu migracji.
  out: process.env.DRIZZLE_OUT ?? "./migrations",
  strict: true,
});
