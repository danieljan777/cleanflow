import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { ConfigError, loadConfig, loadDotEnv } from "./config/config.js";

async function bootstrap(): Promise<void> {
  loadDotEnv();

  let config;
  try {
    config = loadConfig(process.env);
  } catch (e) {
    if (e instanceof ConfigError) {
      // Czytelny komunikat zamiast stack trace – i natychmiastowe zatrzymanie.
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const app = await NestFactory.create(AppModule.forRoot(config));
  app.enableShutdownHooks();
  await app.listen(config.API_PORT, config.API_HOST);
  new Logger("Bootstrap").log(
    `API nasłuchuje na http://${config.API_HOST}:${String(config.API_PORT)}`,
  );
}

await bootstrap();
