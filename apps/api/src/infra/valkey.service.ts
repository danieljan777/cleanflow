import { once } from "node:events";
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { Redis } from "ioredis";
import { APP_CONFIG, type AppConfig } from "../config/config.js";
import { withTimeout } from "./timeout.js";

@Injectable()
export class ValkeyService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ValkeyService.name);
  private lastError: string | null = null;
  readonly client: Redis;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.client = new Redis({
      host: config.VALKEY_HOST,
      port: config.VALKEY_PORT,
      password: config.VALKEY_PASSWORD,
      connectionName: "cleanflow-api",
      // Bez kolejki offline: gdy Valkey nie działa, polecenie od razu zwraca błąd,
      // zamiast czekać w nieskończoność – healthcheck szybko wykrywa awarię.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => Math.min(times * 200, 5_000),
    });
    this.client.on("error", (err: Error) => {
      if (err.message !== this.lastError) {
        this.lastError = err.message;
        this.logger.warn(`Problem z połączeniem do Valkey: ${err.message}`);
      }
    });
    this.client.on("ready", () => {
      if (this.lastError) this.logger.log("Połączenie z Valkey przywrócone");
      this.lastError = null;
    });
  }

  async isUp(timeoutMs = 2_000): Promise<boolean> {
    try {
      // Tuż po starcie klient jest w stanie "connecting" i bez kolejki offline odrzuciłby PING.
      // Czekamy na "ready" (lub błąd połączenia, który events.once zamienia na wyjątek).
      if (this.client.status !== "ready") {
        await once(this.client, "ready", { signal: AbortSignal.timeout(timeoutMs) });
      }
      await withTimeout(this.client.ping(), timeoutMs);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Przy starcie aplikacji czeka (maks. 5 s) na gotowość połączenia, żeby pierwsze żądania
   * (sesje, limity prób) nie trafiły na stan "connecting". Nie blokuje startu, gdy Valkey
   * nie działa – wtedy /health zgłosi "queue: down".
   */
  async onModuleInit(): Promise<void> {
    if (!(await this.isUp(5_000))) {
      this.logger.warn("Valkey niedostępny przy starcie – sesje i limity prób nie będą działać");
    }
  }

  onModuleDestroy(): void {
    this.client.disconnect();
  }
}
