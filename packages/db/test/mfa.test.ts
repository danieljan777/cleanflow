import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/** 2FA w bazie (migracja 0004_mfa.sql), wywołania jako app – jak w API. */
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29sdHNvbHQ$aGFzaGhhc2hoYXNoaGFzaA";
const SECRET = `v1:${"A".repeat(16)}:${"B".repeat(40)}`;

let testDb: TestDatabase;
let admin: pg.Pool;
let app: pg.Pool;

const codes = (n = 10) => Array.from({ length: n }, () => randomBytes(32));

async function user(): Promise<string> {
  const id = randomUUID();
  await app.query(
    "select auth.register($1, 'Firma', null, $2, $3, 'Ola', $4, '2026-11-12-test', '2026-11-12-test')",
    [randomUUID(), id, `${id}@x.pl`, HASH],
  );
  return id;
}

const one = async <T>(sql: string, params: unknown[]): Promise<T> =>
  ((await app.query(sql, params)).rows[0] as { r: T }).r;

const enable = (id: string, hashes: Buffer[] = codes(), step = 100, secret = SECRET) =>
  one<boolean>("select auth.mfa_enable($1, $2, $3, $4) as r", [id, secret, hashes, step]);
const useStep = (id: string, step: number) =>
  one<boolean>("select auth.mfa_use_step($1, $2) as r", [id, step]);
const useCode = (id: string, hash: Buffer) =>
  one<boolean>("select auth.mfa_use_recovery_code($1, $2) as r", [id, hash]);
const status = async (id: string) =>
  (await app.query("select * from auth.mfa_status($1)", [id])).rows[0] as {
    enabled: boolean;
    recovery_codes_left: number;
  };

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  app = new pg.Pool(testDb.app);
});

afterAll(async () => {
  await Promise.all([admin.end(), app.end()]);
  await testDb.drop();
});

describe("tabele 2FA", () => {
  it("app nie ma dostępu do sekretów ani kodów zapasowych", async () => {
    for (const t of ["auth.user_mfa", "auth.mfa_recovery_codes"]) {
      await expectPgError(app.query(`select * from ${t}`), SQLSTATE.INSUFFICIENT_PRIVILEGE);
    }
  });

  it("CHECK odrzuca sekret, który nie jest szyfrogramem v1", async () => {
    const id = await user();
    await expectPgError(enable(id, codes(), 1, "JBSWY3DPEHPK3PXP"), SQLSTATE.CHECK_VIOLATION);
  });
});

describe("auth.mfa_enable / mfa_status / mfa_get", () => {
  it("włącza 2FA z kompletem kodów; status bez sekretu", async () => {
    const id = await user();
    expect(await status(id)).toEqual({ enabled: false, recovery_codes_left: 0 });
    expect(await enable(id)).toBe(true);
    expect(await status(id)).toEqual({ enabled: true, recovery_codes_left: 10 });
    const g = await app.query("select * from auth.mfa_get($1)", [id]);
    expect(g.rows).toEqual([{ secret_enc: SECRET, last_used_step: "100" }]);
  });

  it("ponowne włączenie → false, sekret i kody bez zmian", async () => {
    const id = await user();
    await enable(id);
    const other = `v1:${"C".repeat(16)}:${"D".repeat(40)}`;
    expect(await enable(id, codes(3), 200, other)).toBe(false);
    expect(await status(id)).toEqual({ enabled: true, recovery_codes_left: 10 });
    const g = await app.query("select secret_enc from auth.mfa_get($1)", [id]);
    expect(g.rows[0]).toEqual({ secret_enc: SECRET });
  });

  it("liczba kodów spoza 1–20 → odrzucone", async () => {
    const id = await user();
    await expectPgError(enable(id, []), "22023");
    await expectPgError(enable(id, codes(21)), "22023");
  });
});

describe("auth.mfa_use_step – ochrona przed powtórzeniem kodu", () => {
  it("przyjmuje tylko okno nowsze niż ostatnio użyte", async () => {
    const id = await user();
    await enable(id, codes(), 100);
    expect(await useStep(id, 100)).toBe(false); // kod użyty przy włączaniu
    expect(await useStep(id, 99)).toBe(false);
    expect(await useStep(id, 101)).toBe(true);
    expect(await useStep(id, 101)).toBe(false);
  });

  it("5 równoczesnych użyć tego samego okna → dokładnie jedno się udaje", async () => {
    const id = await user();
    await enable(id, codes(), 100);
    const r = await Promise.all(Array.from({ length: 5 }, () => useStep(id, 150)));
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it("osoba bez 2FA → false", async () => {
    expect(await useStep(await user(), 1)).toBe(false);
  });
});

describe("kody zapasowe", () => {
  it("kod działa raz; cudzy kod nie działa", async () => {
    const id = await user();
    const other = await user();
    const hashes = codes();
    await enable(id, hashes);
    await enable(other, codes());
    const first = hashes[0] ?? Buffer.alloc(32);
    expect(await useCode(other, first)).toBe(false);
    expect(await useCode(id, first)).toBe(true);
    expect(await useCode(id, first)).toBe(false);
    expect((await status(id)).recovery_codes_left).toBe(9);
  });

  it("nowy komplet unieważnia stare kody", async () => {
    const id = await user();
    const old = codes();
    await enable(id, old);
    const fresh = codes(10);
    expect(
      await one<boolean>("select auth.mfa_replace_recovery_codes($1, $2) as r", [id, fresh]),
    ).toBe(true);
    expect(await useCode(id, old[1] ?? Buffer.alloc(32))).toBe(false);
    expect(await useCode(id, fresh[1] ?? Buffer.alloc(32))).toBe(true);
  });

  it("nowy komplet dla osoby bez 2FA → false", async () => {
    expect(
      await one<boolean>("select auth.mfa_replace_recovery_codes($1, $2) as r", [
        await user(),
        codes(),
      ]),
    ).toBe(false);
  });
});

describe("auth.mfa_disable", () => {
  it("usuwa sekret i kody; drugi raz → false", async () => {
    const id = await user();
    await enable(id);
    expect(await one<boolean>("select auth.mfa_disable($1) as r", [id])).toBe(true);
    expect(await status(id)).toEqual({ enabled: false, recovery_codes_left: 0 });
    const left = await admin.query("select 1 from auth.mfa_recovery_codes where user_id = $1", [
      id,
    ]);
    expect(left.rowCount).toBe(0);
    expect(await one<boolean>("select auth.mfa_disable($1) as r", [id])).toBe(false);
  });
});

describe("auth.mfa_policy – obowiązek 2FA dla właściciela", () => {
  const policy = async (id: string) =>
    (await app.query("select * from auth.mfa_policy($1)", [id])).rows[0] as {
      enabled: boolean;
      recovery_codes_left: number;
      owner_since: Date | null;
    };

  it("właściciel prawdziwej firmy → data najwcześniejszego członkostwa 'owner'", async () => {
    const id = await user();
    const p = await policy(id);
    expect(p.enabled).toBe(false);
    expect(p.owner_since).toBeInstanceOf(Date);

    // druga, starsza firma – liczy się najwcześniejsza
    const older = randomUUID();
    await admin.query(`insert into tenants (id, name) values ($1, 'Starsza')`, [older]);
    await admin.query(
      `insert into memberships (tenant_id, user_id, role, created_at)
       values ($1, $2, 'owner', now() - interval '30 days')`,
      [older, id],
    );
    const p2 = await policy(id);
    expect(Date.now() - (p2.owner_since?.getTime() ?? 0)).toBeGreaterThan(29 * 86_400_000);
  });

  it("właściciel wyłącznie firmy demo → owner_since NULL (zwolniony)", async () => {
    const id = await user();
    await admin.query(
      `update tenants set is_demo = true where id in (select tenant_id from memberships where user_id = $1)`,
      [id],
    );
    expect((await policy(id)).owner_since).toBeNull();
  });

  it("inna rola niż owner (np. księgowa) → owner_since NULL", async () => {
    const owner = await user();
    const k = randomUUID();
    await admin.query(`insert into users (id, email, full_name) values ($1, $2, 'K')`, [
      k,
      `${k}@x.pl`,
    ]);
    await admin.query(
      `insert into memberships (tenant_id, user_id, role)
       select tenant_id, $2, 'accountant' from memberships where user_id = $1`,
      [owner, k],
    );
    expect((await policy(k)).owner_since).toBeNull();
  });

  it("włączone 2FA i liczba kodów widoczne w polityce", async () => {
    const id = await user();
    await enable(id);
    expect(await policy(id)).toMatchObject({ enabled: true, recovery_codes_left: 10 });
  });
});
