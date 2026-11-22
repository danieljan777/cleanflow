import "reflect-metadata";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createTestDatabase, type TestDatabase } from "@cleanflow/db/testing";
import pg from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module.js";
import { seedDemoData } from "../src/cli/demo-data.js";
import type { AppConfig } from "../src/config/config.js";
import { createTestValkey } from "./valkey-helpers.js";

/**
 * Seed konta demo (Etap 2, krok 8d): dane zasiewane na ŚWIEŻEJ firmie. Pilnuje, że demo pokazuje
 * czasy trwania i dokładnie jedną celową kolizję ekip oraz że seed jest idempotentny. Wcześniej
 * zawartości seeda nie sprawdzał żaden test. Stała data „dziś” – wynik nie zależy od dnia uruchomienia.
 */
const RUN = randomBytes(4).toString("hex");
const NOW = new Date("2027-03-10T12:00:00Z");

let testDb: TestDatabase;
let vk: Awaited<ReturnType<typeof createTestValkey>>;
let config: AppConfig;
let app: INestApplication;
let admin: pg.Pool;
let ORIGIN: string;
let session: string;
let tenantId: string;
const cleanups: (() => Promise<unknown>)[] = [];

const http = () => request(app.getHttpServer() as Server);

interface JobView {
  id: string;
  employeeId: string | null;
  status: string;
  scheduledAt: string | null;
  durationMinutes: number | null;
  conflictIds: string[];
}
const listJobs = async (): Promise<JobView[]> =>
  (await http().get("/jobs").set("Origin", ORIGIN).set("Cookie", session)).body as JobView[];

beforeAll(async () => {
  testDb = await createTestDatabase();
  cleanups.push(() => testDb.drop());
  vk = await createTestValkey();
  cleanups.push(() => vk.cleanup());
  config = { ...vk.config, POSTGRES_DB: testDb.name };
  ORIGIN = config.WEB_ORIGINS[0] ?? "";
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(config)],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  cleanups.push(() => app.close());
  await app.init();

  const res = await http()
    .post("/auth/register")
    .set("Origin", ORIGIN)
    .send({
      companyName: `Firma seed ${RUN}`,
      acceptTerms: true,
      fullName: "Ola Nowak",
      email: `seed-${RUN}@x.pl`,
      password: "haslo-do-testow-seeda",
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const setCookie = res.headers["set-cookie"] as string[] | string | undefined;
  const cookies = setCookie === undefined ? [] : Array.isArray(setCookie) ? setCookie : [setCookie];
  session = cookies.find((c) => c.startsWith("cf_session="))?.split(";")[0] ?? "";

  admin = new pg.Pool(testDb.admin);
  cleanups.push(() => admin.end());
  const t = await admin.query<{ id: string }>("select id from tenants where name = $1", [
    `Firma seed ${RUN}`,
  ]);
  tenantId = t.rows[0]?.id ?? "";
  expect(tenantId).not.toBe("");
}, 60_000);

afterAll(async () => {
  for (const fn of cleanups.reverse()) await fn();
});

describe("seedDemoData", () => {
  it("zasiewa zlecenia; zlecenia z terminem mają czas trwania, bez terminu – nie", async () => {
    const seeded = await seedDemoData(app, tenantId, NOW);
    const jobs = await listJobs();
    expect(seeded).toBeGreaterThanOrEqual(15);
    expect(jobs).toHaveLength(seeded);

    const scheduled = jobs.filter((j) => j.scheduledAt !== null);
    const unscheduled = jobs.filter((j) => j.scheduledAt === null);
    expect(scheduled.length).toBeGreaterThan(0);
    expect(unscheduled.length).toBeGreaterThan(0);
    for (const j of scheduled) {
      expect(j.durationMinutes, j.id).toBeGreaterThan(0);
    }
    for (const j of unscheduled) expect(j.durationMinutes, j.id).toBeNull();
  });

  it("demo zawiera DOKŁADNIE jedną celową kolizję: dwa otwarte zlecenia jednego pracownika", async () => {
    const jobs = await listJobs();
    const withConflict = jobs.filter((j) => j.conflictIds.length > 0);
    expect(withConflict).toHaveLength(2);
    const [a, b] = withConflict;
    expect(a?.conflictIds).toEqual([b?.id]);
    expect(b?.conflictIds).toEqual([a?.id]);
    expect(a?.employeeId).not.toBeNull();
    expect(a?.employeeId).toBe(b?.employeeId);
    for (const j of withConflict) expect(["zakonczone", "rozliczone"]).not.toContain(j.status);
  });

  it("jest idempotentny: drugie uruchomienie niczego nie dodaje", async () => {
    const before = await listJobs();
    expect(await seedDemoData(app, tenantId, NOW)).toBe(0);
    expect(await listJobs()).toHaveLength(before.length);
  });
});
