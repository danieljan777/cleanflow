import { fileURLToPath } from "node:url";

/** Porty i adresy testów w przeglądarce – osobne niż `pnpm dev` (3000/3001). */
export const WEB_PORT = 3100;
export const API_PORT = 3101;
export const WEB_URL = `http://127.0.0.1:${String(WEB_PORT)}`;
export const API_URL = `http://127.0.0.1:${String(API_PORT)}`;
export const MAILPIT_API = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? "8025"}/api/v1`;

/** Stan przebiegu zapisany przez start-api.ts (nazwa bazy, prefiks Valkey, domena e-maili). */
export const STATE_FILE = fileURLToPath(new URL("./.state.json", import.meta.url));
