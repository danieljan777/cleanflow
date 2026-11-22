import "reflect-metadata";
import { DEMO_ACCOUNT, LEGAL_DOCUMENTS } from "@cleanflow/shared";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module.js";
import { ConfigError, loadConfig, loadDotEnv } from "../config/config.js";
import { DatabaseService } from "../infra/database.service.js";
import { PasswordService } from "../auth/password.service.js";
import { SessionStore } from "../auth/session.store.js";
import { seedDemoData } from "./demo-data.js";

/**
 * Zasiewa firmę demo (krok 10) albo – jeśli już istnieje – resetuje ją do znanego stanu:
 * hasło, wyłączone 2FA, unieważnione sesje. Bezpiecznie uruchamiać wielokrotnie (między
 * testerami współdzielonego konta): `pnpm db:seed-demo`.
 *
 * Identyfikatory są STAŁE (nie losowe) – to, co odróżnia pierwsze uruchomienie od kolejnych.
 */
const DEMO_TENANT_ID = "de000000-0000-0000-0000-000000000001";
const DEMO_USER_ID = "de000000-0000-0000-0000-000000000002";
const DEMO_TENANT_NAME = "Demo CleanFlow";
const DEMO_FULL_NAME = "Zespół CleanFlow";

loadDotEnv();
let config;
try {
  config = loadConfig(process.env);
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

const app = await NestFactory.createApplicationContext(AppModule.forRoot(config), {
  logger: false,
});
try {
  const db = app.get(DatabaseService);
  const passwords = app.get(PasswordService);
  const sessions = app.get(SessionStore);

  const passwordHash = await passwords.hash(DEMO_ACCOUNT.password);
  const { rows } = await db.pool.query<{ admin_seed_demo_tenant: "created" | "reset" }>(
    "select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)",
    [
      DEMO_TENANT_ID,
      DEMO_TENANT_NAME,
      DEMO_USER_ID,
      DEMO_ACCOUNT.email,
      DEMO_FULL_NAME,
      passwordHash,
      LEGAL_DOCUMENTS.terms.version,
      LEGAL_DOCUMENTS.privacy.version,
    ],
  );
  const result = rows[0]?.admin_seed_demo_tenant;

  if (result === "created") {
    console.log(`Firma demo utworzona: ${DEMO_ACCOUNT.email}`);
  } else if (result === "reset") {
    const removed = await sessions.destroyAllForUser(DEMO_USER_ID);
    console.log(
      `Firma demo zresetowana: ${DEMO_ACCOUNT.email} (unieważniono ${String(removed)} sesji)`,
    );
  } else {
    throw new Error(`Nieoczekiwany wynik auth.admin_seed_demo_tenant: ${String(result)}`);
  }

  const seeded = await seedDemoData(app, DEMO_TENANT_ID);
  console.log(
    seeded > 0
      ? `Dane demo dodane (zleceń: ${String(seeded)})`
      : "Dane demo pominięte – firma ma już klientów",
  );
} finally {
  await app.close();
}
