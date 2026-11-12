import { randomBytes } from "node:crypto";
import { type AppConfig, loadConfig, loadDotEnv } from "../src/config/config.js";
import { ValkeyService } from "../src/infra/valkey.service.js";

/**
 * Prawdziwy Valkey z UNIKALNYM prefiksem kluczy na przebieg testów – testy nie mieszają się
 * z sesjami z pracy deweloperskiej ani ze sobą nawzajem. `cleanup()` usuwa wszystkie klucze prefiksu.
 */
export async function createTestValkey(): Promise<{
  config: AppConfig;
  valkey: ValkeyService;
  cleanup(): Promise<void>;
}> {
  loadDotEnv();
  const config = loadConfig({
    ...process.env,
    VALKEY_KEY_PREFIX: `cf_test_${randomBytes(4).toString("hex")}:`,
  });
  const valkey = new ValkeyService(config);
  if (!(await valkey.isUp(5_000))) throw new Error("Valkey niedostępny – uruchom docker compose");

  return {
    config,
    valkey,
    async cleanup() {
      let cursor = "0";
      do {
        const [next, keys] = await valkey.client.scan(
          cursor,
          "MATCH",
          `${config.VALKEY_KEY_PREFIX}*`,
          "COUNT",
          500,
        );
        if (keys.length) await valkey.client.del(...keys);
        cursor = next;
      } while (cursor !== "0");
      valkey.onModuleDestroy();
    },
  };
}
