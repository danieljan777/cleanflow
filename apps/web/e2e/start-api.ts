/**
 * Start API dla testów w przeglądarce – na JEDNORAZOWEJ bazie (pełny układ ról i migracje),
 * z własnym prefiksem kluczy Valkey i domeną e-maili przebiegu. Po SIGTERM/SIGINT (koniec
 * testów) usuwa bazę, klucze Valkey i maile przebiegu. Uruchamiany przez Playwright
 * (webServer) poleceniem `node e2e/start-api.ts` (Node 24 wykonuje TypeScript bez kompilacji).
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadRootEnv } from "@cleanflow/db";
import { createTestDatabase } from "@cleanflow/db/testing";
import { Redis } from "ioredis";
import {
  API_PORT,
  MAILPIT_API,
  MF_PORT,
  MF_URL,
  STATE_FILE,
  UUG_PORT,
  UUG_URL,
  WEB_URL,
} from "./config.ts";
import { startFakeMf } from "./fake-mf.ts";
import { startFakeUug } from "./fake-uug.ts";

loadRootEnv();
const run = randomBytes(4).toString("hex");
const valkeyPrefix = `cf_e2e_${run}:`;
const mailDomain = `r${run}.test.local`;

const fakeMf = await startFakeMf(MF_PORT);
const fakeUug = await startFakeUug(UUG_PORT);
const db = await createTestDatabase();
writeFileSync(STATE_FILE, JSON.stringify({ dbName: db.name, valkeyPrefix, mailDomain }));

const api = spawn(
  process.execPath,
  [fileURLToPath(new URL("../../api/dist/main.js", import.meta.url))],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      API_PORT: String(API_PORT),
      POSTGRES_DB: db.name,
      VALKEY_KEY_PREFIX: valkeyPrefix,
      WEB_ORIGINS: WEB_URL,
      WEB_APP_URL: WEB_URL,
      MF_VAT_API_URL: MF_URL,
      GEOCODER_PROVIDER: "gugik-uug",
      GEOCODER_URL: UUG_URL,
    },
  },
);

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  api.kill("SIGTERM");
  fakeMf.close();
  fakeUug.close();
  const valkey = new Redis({
    host: "127.0.0.1",
    port: Number(process.env.VALKEY_PORT ?? 6379),
    password: process.env.VALKEY_PASSWORD ?? "",
    lazyConnect: true,
  });
  await Promise.allSettled([
    db.drop(),
    (async () => {
      await valkey.connect();
      let cursor = "0";
      do {
        const [next, keys] = await valkey.scan(cursor, "MATCH", `${valkeyPrefix}*`, "COUNT", 500);
        if (keys.length) await valkey.del(...keys);
        cursor = next;
      } while (cursor !== "0");
      valkey.disconnect();
    })(),
    (async () => {
      const q = encodeURIComponent(`to:${mailDomain}`);
      const res = await fetch(`${MAILPIT_API}/search?query=${q}`);
      const { messages } = (await res.json()) as { messages: { ID: string }[] };
      if (messages.length) {
        await fetch(`${MAILPIT_API}/messages`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ IDs: messages.map((m) => m.ID) }),
        });
      }
    })(),
  ]);
  rmSync(STATE_FILE, { force: true });
  process.exit(code);
}

process.on("SIGTERM", () => void stop(0));
process.on("SIGINT", () => void stop(0));
api.on("exit", (code) => void stop(code ?? 1));
