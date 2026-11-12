import { connectionFromEnv, loadRootEnv } from "../env.js";
import { setupRoles } from "../setup-roles.js";

loadRootEnv();

try {
  const admin = connectionFromEnv("admin");
  const owner = connectionFromEnv("owner");
  const app = connectionFromEnv("app");
  await setupRoles(admin, owner, app);
  console.log(
    `Role skonfigurowane w bazie ${admin.database}: właściciel=${owner.user}, aplikacja=${app.user}`,
  );
} catch (e) {
  console.error("Konfiguracja ról nie powiodła się:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
