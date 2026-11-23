import { fileURLToPath } from "node:url";

/** Porty i adresy testów w przeglądarce – osobne niż `pnpm dev` (3000/3001). */
export const WEB_PORT = 3100;
export const API_PORT = 3101;
export const WEB_URL = `http://127.0.0.1:${String(WEB_PORT)}`;
export const API_URL = `http://127.0.0.1:${String(API_PORT)}`;
/** Fałszywy rejestr MF (e2e/fake-mf.ts) – API testowe pyta jego, nigdy prawdziwego MF. */
export const MF_PORT = 3102;
export const MF_URL = `http://127.0.0.1:${String(MF_PORT)}/api`;
/** Fałszywy geokoder GUGiK UUG (e2e/fake-uug.ts) – API testowe ma geokodowanie włączone TYLKO na niego. */
export const UUG_PORT = 3103;
export const UUG_URL = `http://127.0.0.1:${String(UUG_PORT)}/uug`;
export const MAILPIT_API = `http://127.0.0.1:${process.env.MAILPIT_UI_PORT ?? "8025"}/api/v1`;

/** Stan przebiegu zapisany przez start-api.ts (nazwa bazy, prefiks Valkey, domena e-maili). */
export const STATE_FILE = fileURLToPath(new URL("./.state.json", import.meta.url));
