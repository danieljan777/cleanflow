import { type DynamicModule, Module } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "./config/config.js";
import { HealthController } from "./health/health.controller.js";
import { DatabaseService } from "./infra/database.service.js";
import { ValkeyService } from "./infra/valkey.service.js";

@Module({})
export class AppModule {
  /** Konfiguracja przekazywana jawnie – testy podają własną bez czytania .env. */
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      global: true,
      controllers: [HealthController],
      providers: [{ provide: APP_CONFIG, useValue: config }, DatabaseService, ValkeyService],
      exports: [APP_CONFIG, DatabaseService, ValkeyService],
    };
  }
}
