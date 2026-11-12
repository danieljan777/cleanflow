import { connectionFromEnv, loadRootEnv } from "../env.js";
import { runMigrations } from "../migrate.js";

loadRootEnv();
const connection = connectionFromEnv();

try {
  await runMigrations(connection);
  console.log(
    `Migracje zastosowane: ${String(connection.database)} @ ${String(connection.host)}:${String(connection.port)}`,
  );
} catch (e) {
  console.error("Migracja nie powiodła się:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
