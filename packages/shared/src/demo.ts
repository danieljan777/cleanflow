/**
 * Dane konta demo – PUBLICZNE i jawne (materiał promocyjny, nie sekret). Zasiewa/resetuje je
 * `pnpm db:seed-demo` (apps/api/src/cli/seed-demo.ts); bezpiecznie uruchamiać wielokrotnie.
 */
export const DEMO_ACCOUNT = {
  email: "demo@cleanflow.local",
  password: "Sprobuj-CleanFlow-2026",
} as const;
