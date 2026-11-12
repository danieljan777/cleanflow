import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/** Funkcje resetu i zmiany hasła (migracja 0003_password.sql), wywoływane jako app. */
const HASH_OLD = "$argon2id$v=19$m=19456,t=2,p=1$c29sdHNvbHQ$c3RhcnloYXNoc3Rhcnk";
const HASH_NEW = "$argon2id$v=19$m=19456,t=2,p=1$c29sdHNvbHQ$bm93eWhhc2hub3d5aA";

let testDb: TestDatabase;
let admin: pg.Pool;
let app: pg.Pool;

const newToken = () => {
  const token = randomBytes(32);
  return { token, hash: createHash("sha256").update(token).digest() };
};

async function user(email: string): Promise<string> {
  const tenantId = randomUUID();
  const userId = randomUUID();
  await app.query(
    "select auth.register($1, 'Firma', null, $2, $3, 'Ola Nowak', $4, '2026-11-12-test', '2026-11-12-test')",
    [tenantId, userId, email, HASH_OLD],
  );
  return userId;
}

const request = (email: string, hash: Buffer, ttl = "30 minutes") =>
  app.query<{ user_id: string; full_name: string; locale: string }>(
    "select * from auth.reset_request($1, $2, $3::interval)",
    [email, hash, ttl],
  );

const consume = async (hash: Buffer, newHash = HASH_NEW) =>
  (await app.query<{ u: string | null }>("select auth.reset_consume($1, $2) as u", [hash, newHash]))
    .rows[0]?.u ?? null;

const passwordOf = async (userId: string) =>
  (
    await admin.query<{ password_hash: string }>(
      "select password_hash from auth.user_credentials where user_id = $1",
      [userId],
    )
  ).rows[0]?.password_hash;

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  app = new pg.Pool(testDb.app);
});

afterAll(async () => {
  await Promise.all([admin.end(), app.end()]);
  await testDb.drop();
});

describe("auth.password_reset_tokens", () => {
  it("app nie ma dostępu do tabeli tokenów", async () => {
    await expectPgError(
      app.query("select * from auth.password_reset_tokens"),
      SQLSTATE.INSUFFICIENT_PRIVILEGE,
    );
  });

  it("w bazie jest SHA-256 tokenu, nie sam token", async () => {
    const id = await user("skrot@x.pl");
    const { token, hash } = newToken();
    await request("skrot@x.pl", hash);
    const { rows } = await admin.query<{ token_hash: Buffer }>(
      "select token_hash from auth.password_reset_tokens where user_id = $1",
      [id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash.equals(hash)).toBe(true);
    expect(rows[0]?.token_hash.equals(token)).toBe(false);
  });
});

describe("auth.reset_request", () => {
  it("istniejący adres (dowolna wielkość liter) → dane do e-maila", async () => {
    const id = await user("reset@x.pl");
    const { rows } = await request("RESET@x.pl", newToken().hash);
    expect(rows).toEqual([{ user_id: id, full_name: "Ola Nowak", locale: "pl" }]);
  });

  it("nieznany adres lub osoba bez hasła → 0 wierszy i brak tokenu", async () => {
    await admin.query(`insert into users (email, full_name) values ('bez-hasla@x.pl', 'B')`);
    expect((await request("nie-ma@x.pl", newToken().hash)).rowCount).toBe(0);
    expect((await request("bez-hasla@x.pl", newToken().hash)).rowCount).toBe(0);
    const n = await admin.query(
      `select 1 from auth.password_reset_tokens t join users u on u.id = t.user_id
       where u.email in ('nie-ma@x.pl', 'bez-hasla@x.pl')`,
    );
    expect(n.rowCount).toBe(0);
  });

  it("ważność spoza (0, 1 h] → odrzucone", async () => {
    await user("ttl@x.pl");
    await expectPgError(request("ttl@x.pl", newToken().hash, "2 hours"), "22023");
    await expectPgError(request("ttl@x.pl", newToken().hash, "0 seconds"), "22023");
  });
});

describe("auth.reset_consume", () => {
  it("ustawia nowe hasło i zwraca osobę; drugie użycie tokenu → NULL", async () => {
    const id = await user("uzyj@x.pl");
    const { hash } = newToken();
    await request("uzyj@x.pl", hash);
    expect(await consume(hash)).toBe(id);
    expect(await passwordOf(id)).toBe(HASH_NEW);
    expect(await consume(hash, HASH_OLD)).toBeNull();
    expect(await passwordOf(id)).toBe(HASH_NEW);
  });

  it("wygasły token → NULL, hasło bez zmian", async () => {
    const id = await user("wygasly@x.pl");
    const { hash } = newToken();
    await request("wygasly@x.pl", hash);
    await admin.query(
      `update auth.password_reset_tokens
       set created_at = now() - interval '2 hours', expires_at = now() - interval '1 second'
       where user_id = $1`,
      [id],
    );
    expect(await consume(hash)).toBeNull();
    expect(await passwordOf(id)).toBe(HASH_OLD);
  });

  it("nowe żądanie unieważnia poprzedni token", async () => {
    const id = await user("dwa@x.pl");
    const first = newToken();
    const second = newToken();
    await request("dwa@x.pl", first.hash);
    await request("dwa@x.pl", second.hash);
    expect(await consume(first.hash)).toBeNull();
    expect(await consume(second.hash)).toBe(id);
  });

  it("nieznany token → NULL", async () => {
    expect(await consume(newToken().hash)).toBeNull();
  });

  it("równoczesne użycie tego samego tokenu – tylko jedno się udaje", async () => {
    await user("wyscig@x.pl");
    const { hash } = newToken();
    await request("wyscig@x.pl", hash);
    const results = await Promise.all(Array.from({ length: 5 }, () => consume(hash)));
    expect(results.filter((r) => r !== null)).toHaveLength(1);
  });
});

describe("auth.set_password_hash", () => {
  it("zmienia skrót tylko, gdy obecny się zgadza (porównaj i zamień)", async () => {
    const id = await user("cas@x.pl");
    const set = async (oldHash: string, newHash: string) =>
      (
        await app.query<{ ok: boolean }>("select auth.set_password_hash($1, $2, $3) as ok", [
          id,
          oldHash,
          newHash,
        ])
      ).rows[0]?.ok;
    expect(await set(HASH_NEW, HASH_NEW)).toBe(false);
    expect(await passwordOf(id)).toBe(HASH_OLD);
    expect(await set(HASH_OLD, HASH_NEW)).toBe(true);
    expect(await passwordOf(id)).toBe(HASH_NEW);
  });

  it("CHECK formatu skrótu nadal obowiązuje", async () => {
    const id = await user("cas2@x.pl");
    await expectPgError(
      app.query("select auth.set_password_hash($1, $2, 'jawne-haslo')", [id, HASH_OLD]),
      SQLSTATE.CHECK_VIOLATION,
    );
  });
});
