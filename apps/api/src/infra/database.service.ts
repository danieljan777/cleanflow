import { Inject, Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { withTimeout } from "./timeout.js";

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  readonly pool: pg.Pool;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.pool = new pg.Pool({
      host: config.POSTGRES_HOST,
      port: config.POSTGRES_PORT,
      user: config.DB_APP_USER,
      password: config.DB_APP_PASSWORD,
      database: config.POSTGRES_DB,
      max: 10,
      connectionTimeoutMillis: 2_000,
      application_name: "cleanflow-api",
    });
    // Błąd bezczynnego połączenia (np. restart bazy) nie może zabić procesu.
    this.pool.on("error", (err) => {
      this.logger.warn(`Utracono połączenie z PostgreSQL: ${err.message}`);
    });
    this.db = drizzle({ client: this.pool });
  }

  /** Drizzle na tej samej puli – dane firm WYŁĄCZNIE przez `withTenant(db, …)`. */
  readonly db: NodePgDatabase;

  async isUp(timeoutMs = 2_000): Promise<boolean> {
    try {
      await withTimeout(this.pool.query("select 1"), timeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
