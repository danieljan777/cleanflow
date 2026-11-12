import { connectionFromEnv, loadRootEnv } from "../env.js";
import { runMigrations } from "../migrate.js";

loadRootEnv();

try {
  // Migracje jako właściciel tabel – nie jako superużytkownik.
  const connection = connectionFromEnv("owner");
  await runMigrations(connection);
  console.log(
    `Migracje zastosowane jako ${connection.user}: ${connection.database} @ ${connection.host}:${String(connection.port)}`,
  );
} catch (e) {
  console.error("Migracja nie powiodła się:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
