import "reflect-metadata";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { type AppConfig, loadConfig, loadDotEnv } from "../src/config/config.js";

/**
 * Test integracyjny – wymaga działającego stosu: `docker compose up -d`.
 */
let baseConfig: AppConfig;
let app: INestApplication | undefined;

function http(instance: INestApplication) {
  return request(instance.getHttpServer() as Server);
}

async function startApp(config: AppConfig): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
  }).compile();
  const instance = moduleRef.createNestApplication({ logger: false });
  await instance.init();
  return instance;
}

beforeAll(() => {
  loadDotEnv();
  baseConfig = loadConfig(process.env);
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("GET /health", () => {
  it("zwraca 200 i stan 'up', gdy PostgreSQL i Valkey działają", async () => {
    app = await startApp(baseConfig);
    const res = await http(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", db: "up", queue: "up" });
  });

  it("zwraca 503 i 'queue: down', gdy Valkey jest nieosiągalny", async () => {
    // Port 1 – nic tam nie nasłuchuje, połączenie zostanie odrzucone.
    app = await startApp({ ...baseConfig, VALKEY_PORT: 1 });
    const res = await http(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "error", db: "up", queue: "down" });
  });

  it("zwraca 503 i 'db: down', gdy hasło do bazy jest błędne", async () => {
    app = await startApp({ ...baseConfig, POSTGRES_PASSWORD: "zle-haslo" });
    const res = await http(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: "error", db: "down" });
  });
});
