import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Krok 10: konto demo. auth.admin_seed_demo_tenant tworzy firmę przy pierwszym wywołaniu
 * i resetuje ją (hasło + wyłączone 2FA) przy kolejnych – bezpiecznie między testerami
 * współdzielonego konta. Reset jest ograniczony do firm is_demo=true.
 */
const { INSUFFICIENT_PRIVILEGE } = SQLSTATE;
/** `RAISE ... USING ERRCODE = '22023'` (invalid_parameter_value) – jak przy auth.register. */
const INVALID_PARAMETER_VALUE = "22023";
const HASH1 = "$argon2id$v=19$m=19456,t=2,p=1$aaaaaaaaaaaa$aGFzaGhhc2hoYXNoaGFzaA";
const HASH2 = "$argon2id$v=19$m=19456,t=2,p=1$bbbbbbbbbbbb$ZHJ1Z2lob2dpbm5laGFzaA";
const TERMS = "2026-11-12-robocza";

let testDb: TestDatabase;
let admin: pg.Pool;
let app: pg.Pool;

async function seed(
  tenantId: string,
  userId: string,
  email: string,
  hash: string,
  pool: pg.Pool = app,
) {
  return pool.query<{ admin_seed_demo_tenant: string }>(
    "select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)",
    [tenantId, "Demo testowa", userId, email, "Zespół Demo", hash, TERMS, TERMS],
  );
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  app = new pg.Pool(testDb.app);
});

afterAll(async () => {
  await admin.end();
  await app.end();
  await testDb.drop();
});

describe("auth.admin_seed_demo_tenant", () => {
  it("pierwsze wywołanie tworzy firmę is_demo=true, osobę i hasło", async () => {
    const tenantId = randomUUID();
    const userId = randomUUID();
    const email = `demo-${userId.slice(0, 8)}@x.pl`;
    const r = await seed(tenantId, userId, email, HASH1);
    expect(r.rows[0]?.admin_seed_demo_tenant).toBe("created");

    const t = await admin.query<{ is_demo: boolean }>("select is_demo from tenants where id = $1", [
      tenantId,
    ]);
    expect(t.rows[0]?.is_demo).toBe(true);
    const c = await admin.query<{ password_hash: string }>(
      "select password_hash from auth.user_credentials where user_id = $1",
      [userId],
    );
    expect(c.rows[0]?.password_hash).toBe(HASH1);
  });

  it("drugie wywołanie resetuje hasło i wyłącza 2FA (z kodami zapasowymi), nie tworzy duplikatu", async () => {
    const tenantId = randomUUID();
    const userId = randomUUID();
    const email = `demo-${userId.slice(0, 8)}@x.pl`;
    await seed(tenantId, userId, email, HASH1);

    // Symulacja: ktoś włączył 2FA na koncie demo.
    await admin.query(
      "insert into auth.user_mfa (user_id, secret_enc, last_used_step) values ($1, 'v1:aaaaaaaaaaaaaaaa:bbbb', 0)",
      [userId],
    );
    await admin.query("insert into auth.mfa_recovery_codes (user_id, code_hash) values ($1, $2)", [
      userId,
      Buffer.alloc(32, 1),
    ]);

    const r = await seed(tenantId, userId, email, HASH2);
    expect(r.rows[0]?.admin_seed_demo_tenant).toBe("reset");

    const count = await admin.query<{ n: number }>(
      "select count(*)::int as n from tenants where is_demo = true and id = $1",
      [tenantId],
    );
    expect(count.rows[0]?.n).toBe(1);

    const c = await admin.query<{ password_hash: string }>(
      "select password_hash from auth.user_credentials where user_id = $1",
      [userId],
    );
    expect(c.rows[0]?.password_hash).toBe(HASH2);

    const mfa = await admin.query("select 1 from auth.user_mfa where user_id = $1", [userId]);
    expect(mfa.rowCount).toBe(0);
    const codes = await admin.query("select 1 from auth.mfa_recovery_codes where user_id = $1", [
      userId,
    ]);
    expect(codes.rowCount).toBe(0);
  });

  it("firma istnieje, ale NIE jest demo → odmowa (prawdziwe konto zostaje nietknięte)", async () => {
    const tenantId = randomUUID();
    const userId = randomUUID();
    const email = `nie-demo-${userId.slice(0, 8)}@x.pl`;
    await app.query(
      "select auth.register($1, 'Prawdziwa firma', null, $2, $3, 'Jan', $4, $5, $6)",
      [tenantId, userId, email, HASH1, TERMS, TERMS],
    );

    await expectPgError(seed(tenantId, userId, email, HASH2), INVALID_PARAMETER_VALUE);

    const c = await admin.query<{ password_hash: string }>(
      "select password_hash from auth.user_credentials where user_id = $1",
      [userId],
    );
    expect(c.rows[0]?.password_hash).toBe(HASH1);
  });

  it("app nie może wywołać funkcji z pominięciem ograniczenia do firm demo – zawsze przez guard", async () => {
    // Pokryte też przez test ogólny: strażnik funkcji SECURITY DEFINER (auth.test.ts) –
    // sprawdza, że PUBLIC nie ma EXECUTE na ŻADNEJ funkcji auth.*, w tym na tej.
    const c = await admin.connect();
    const nobody = `cleanflow_test_nobody_${randomUUID().slice(0, 8)}`;
    try {
      await c.query(`create role ${nobody} nologin`);
      await c.query("begin");
      await c.query(`set local role ${nobody}`);
      await expectPgError(
        c.query("select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)", [
          randomUUID(),
          "X",
          randomUUID(),
          "x@x.pl",
          "X",
          HASH1,
          TERMS,
          TERMS,
        ]),
        INSUFFICIENT_PRIVILEGE,
      );
      await c.query("rollback");
    } finally {
      await c.query(`drop role if exists ${nobody}`);
      c.release();
    }
  });

  it("owner (bez BYPASSRLS) nie może wywołać funkcji – tylko app i admin", async () => {
    const owner = new pg.Pool(testDb.owner);
    try {
      await expectPgError(
        owner.query("select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)", [
          randomUUID(),
          "X",
          randomUUID(),
          "x@x.pl",
          "X",
          HASH1,
          TERMS,
          TERMS,
        ]),
        INSUFFICIENT_PRIVILEGE,
      );
    } finally {
      await owner.end();
    }
  });
});
