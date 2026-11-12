import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH_ROLE } from "../src/setup-roles.js";
import { createTestDatabase, expectPgError, SQLSTATE, type TestDatabase } from "./helpers.js";

/**
 * Warstwa logowania w bazie: tabela auth.user_credentials i funkcje SECURITY DEFINER.
 * Wywołania jak w API – jako app, bez kontekstu firmy.
 */
const { INSUFFICIENT_PRIVILEGE, UNIQUE_VIOLATION, CHECK_VIOLATION } = SQLSTATE;
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$c29sdHNvbHQ$aGFzaGhhc2hoYXNoaGFzaA";

let testDb: TestDatabase;
let admin: pg.Pool;
let owner: pg.Pool;
let app: pg.Pool;

interface Registration {
  tenantId: string;
  userId: string;
  email: string;
  tenantName?: string;
  hash?: string;
  nip?: string | null;
  termsVersion?: string | null;
  privacyVersion?: string | null;
}

const TERMS = "2026-11-12-robocza";

function register(r: Registration, pool: pg.Pool = app) {
  return pool.query("select auth.register($1, $2, $3, $4, $5, $6, $7, $8, $9)", [
    r.tenantId,
    r.tenantName ?? "Firma testowa",
    r.nip ?? null,
    r.userId,
    r.email,
    "Jan Testowy",
    r.hash ?? HASH,
    r.termsVersion === undefined ? TERMS : r.termsVersion,
    r.privacyVersion === undefined ? TERMS : r.privacyVersion,
  ]);
}

const fresh = (email: string): Registration => ({
  tenantId: randomUUID(),
  userId: randomUUID(),
  email,
});

async function exists(table: string, id: string, column = "id"): Promise<boolean> {
  const r = await admin.query(`select 1 from ${table} where ${column} = $1`, [id]);
  return r.rowCount === 1;
}

beforeAll(async () => {
  testDb = await createTestDatabase();
  admin = new pg.Pool(testDb.admin);
  owner = new pg.Pool(testDb.owner);
  app = new pg.Pool(testDb.app);
});

afterAll(async () => {
  await Promise.all([admin.end(), owner.end(), app.end()]);
  await testDb.drop();
});

describe("auth.user_credentials – niedostępne dla aplikacji", () => {
  it("app nie odczyta skrótów haseł", async () => {
    await expectPgError(app.query("select * from auth.user_credentials"), INSUFFICIENT_PRIVILEGE);
  });

  it("app nie zapisze hasła z pominięciem funkcji", async () => {
    await expectPgError(
      app.query(`insert into auth.user_credentials (user_id, password_hash) values ($1, $2)`, [
        randomUUID(),
        HASH,
      ]),
      INSUFFICIENT_PRIVILEGE,
    );
  });

  it("owner bez kontekstu widzi 0 wierszy (FORCE RLS bez polityk)", async () => {
    await register(fresh("force@x.pl"));
    expect((await owner.query("select 1 from auth.user_credentials")).rowCount).toBe(0);
  });

  it("CHECK odrzuca jawne hasło zamiast skrótu Argon2id", async () => {
    await expectPgError(
      register({ ...fresh("jawne@x.pl"), hash: "moje-tajne-haslo" }),
      CHECK_VIOLATION,
    );
  });
});

describe("auth.register", () => {
  it("tworzy firmę, osobę, członkostwo 'owner' i hasło", async () => {
    const r = fresh("wlasciciel@x.pl");
    await register({ ...r, tenantName: "Lśniący Dom", nip: "5260250274" });

    const t = await admin.query("select name, nip from tenants where id = $1", [r.tenantId]);
    expect(t.rows[0]).toEqual({ name: "Lśniący Dom", nip: "5260250274" });
    const m = await admin.query(
      "select role from memberships where tenant_id = $1 and user_id = $2",
      [r.tenantId, r.userId],
    );
    expect(m.rows[0]).toEqual({ role: "owner" });
    expect(await exists("auth.user_credentials", r.userId, "user_id")).toBe(true);
  });

  it("błąd w połowie (zły e-mail) nie zostawia firmy – całość jest atomowa", async () => {
    const r = fresh("bez-malpy");
    await expectPgError(register(r), CHECK_VIOLATION, "users_email_format");
    expect(await exists("tenants", r.tenantId)).toBe(false);
    expect(await exists("users", r.userId)).toBe(false);
  });

  it("zajęty e-mail (inna wielkość liter) – odrzucony, nic nie zostaje zapisane", async () => {
    await register(fresh("zajety@x.pl"));
    const r = fresh("Zajety@X.pl");
    await expectPgError(register(r), UNIQUE_VIOLATION, "users_email_lower_unique");
    expect(await exists("tenants", r.tenantId)).toBe(false);
  });

  it("zarejestrowane dane są widoczne przez RLS w kontekście nowej firmy", async () => {
    const r = fresh("rls@x.pl");
    await register(r);
    const c = await app.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.tenant_id', $1, true)", [r.tenantId]);
      const u = await c.query("select email from users");
      expect(u.rows).toEqual([{ email: "rls@x.pl" }]);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});

describe("zgody przy rejestracji (auth.terms_acceptances)", () => {
  it("rejestracja zapisuje akceptację regulaminu i polityki prywatności z wersją i czasem", async () => {
    const r = fresh("zgody@x.pl");
    await register({ ...r, termsVersion: "2026-11-12-r1", privacyVersion: "2026-11-12-p1" });
    const { rows } = await admin.query<{ document: string; version: string; recent: boolean }>(
      `select document, version, accepted_at > now() - interval '1 minute' as recent
       from auth.terms_acceptances where user_id = $1 order by document`,
      [r.userId],
    );
    expect(rows).toEqual([
      { document: "privacy", version: "2026-11-12-p1", recent: true },
      { document: "terms", version: "2026-11-12-r1", recent: true },
    ]);
  });

  it.each([
    ["regulaminu", { termsVersion: null }],
    ["polityki prywatności", { privacyVersion: null }],
  ])("bez akceptacji %s → odrzucone, konto nie powstaje", async (_label, missing) => {
    const r = fresh(`bez-zgody-${randomUUID().slice(0, 6)}@x.pl`);
    await expectPgError(register({ ...r, ...missing }), "22023");
    expect(await exists("users", r.userId)).toBe(false);
    expect(await exists("tenants", r.tenantId)).toBe(false);
  });

  it("wersja w złym formacie → odrzucone (CHECK), konto nie powstaje", async () => {
    const r = fresh("zla-wersja@x.pl");
    await expectPgError(register({ ...r, termsVersion: "najnowsza" }), CHECK_VIOLATION);
    expect(await exists("users", r.userId)).toBe(false);
  });

  it("app nie ma dostępu do tabeli zgód", async () => {
    await expectPgError(app.query("select * from auth.terms_acceptances"), INSUFFICIENT_PRIVILEGE);
  });

  it("stara 7-argumentowa auth.register nie istnieje (nie da się pominąć zgód)", async () => {
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from pg_proc
       where pronamespace = 'auth'::regnamespace and proname = 'register' and pronargs <> 9`,
    );
    expect(rows[0]?.n).toBe(0);
  });
});

describe("auth.login_lookup", () => {
  it("zwraca skrót tylko dla podanego adresu, bez względu na wielkość liter", async () => {
    const r = fresh("login@x.pl");
    await register(r);
    const res = await app.query("select * from auth.login_lookup($1)", ["LOGIN@x.PL"]);
    expect(res.rows).toEqual([{ user_id: r.userId, password_hash: HASH }]);
  });

  it("nieznany adres – 0 wierszy", async () => {
    const res = await app.query("select * from auth.login_lookup($1)", ["nie-ma@x.pl"]);
    expect(res.rowCount).toBe(0);
  });

  it("osoba bez hasła (niedokończone zaproszenie) – 0 wierszy", async () => {
    await admin.query(`insert into users (email, full_name) values ('zaproszony@x.pl', 'Z')`);
    const res = await app.query("select * from auth.login_lookup($1)", ["zaproszony@x.pl"]);
    expect(res.rowCount).toBe(0);
  });
});

describe("auth.user_tenants", () => {
  it("zwraca wyłącznie firmy tej osoby (księgowa w dwóch firmach)", async () => {
    const a = fresh("szef-a@x.pl");
    const b = fresh("szef-b@x.pl");
    await register({ ...a, tenantName: "A Sprzątanie" });
    await register({ ...b, tenantName: "B Sprzątanie" });
    const ksiegowa = randomUUID();
    await admin.query(
      `insert into users (id, email, full_name) values ($1, 'ksiegowa@x.pl', 'K')`,
      [ksiegowa],
    );
    await admin.query(
      `insert into memberships (tenant_id, user_id, role) values ($1, $3, 'accountant'), ($2, $3, 'accountant')`,
      [a.tenantId, b.tenantId, ksiegowa],
    );

    const res = await app.query("select * from auth.user_tenants($1)", [ksiegowa]);
    expect(res.rows).toEqual([
      { tenant_id: a.tenantId, tenant_name: "A Sprzątanie", role: "accountant" },
      { tenant_id: b.tenantId, tenant_name: "B Sprzątanie", role: "accountant" },
    ]);
    const own = await app.query("select tenant_id from auth.user_tenants($1)", [a.userId]);
    expect(own.rows).toEqual([{ tenant_id: a.tenantId }]);
  });
});

describe("kto może wywołać funkcje auth", () => {
  const calls: [string, string][] = [
    [
      "auth.register",
      "select auth.register(gen_random_uuid(), 'X', null, gen_random_uuid(), 'x@x.pl', 'X', 'x', '2026-11-12-test', '2026-11-12-test')",
    ],
    ["auth.login_lookup", "select * from auth.login_lookup('a@x.pl')"],
    ["auth.user_tenants", "select * from auth.user_tenants(gen_random_uuid())"],
  ];

  it.each(calls)("%s: owner – odrzucone (42501)", async (_f, sql) => {
    await expectPgError(owner.query(sql), INSUFFICIENT_PRIVILEGE);
  });

  it.each(calls)("%s: rola bez uprawnień (PUBLIC) – odrzucone (42501)", async (_f, sql) => {
    const c = await admin.connect();
    const nobody = `cleanflow_test_nobody_${randomUUID().slice(0, 8)}`;
    try {
      await c.query(`create role ${nobody} nologin`);
      await c.query("begin");
      await c.query(`set local role ${nobody}`);
      await expectPgError(c.query(sql), INSUFFICIENT_PRIVILEGE);
      await c.query("rollback");
    } finally {
      await c.query(`drop role if exists ${nobody}`);
      c.release();
    }
  });
});

describe(`rola ${AUTH_ROLE}`, () => {
  it("nie może się logować, omija RLS, nie ma hasła, a app nie jest jej członkiem", async () => {
    const r = await admin.query<{
      rolcanlogin: boolean;
      rolbypassrls: boolean;
      rolsuper: boolean;
      has_password: boolean;
      app_member: boolean;
    }>(
      `select rolcanlogin, rolbypassrls, rolsuper, rolpassword is not null as has_password,
              pg_has_role($2, oid, 'MEMBER') as app_member
       from pg_authid where rolname = $1`,
      [AUTH_ROLE, testDb.app.user],
    );
    expect(r.rows[0]).toEqual({
      rolcanlogin: false,
      rolbypassrls: true,
      rolsuper: false,
      has_password: false,
      app_member: false,
    });
  });

  it("próba połączenia jako ta rola – odrzucona", async () => {
    const c = new pg.Client({ ...testDb.app, user: AUTH_ROLE, password: "cokolwiek" });
    await expect(c.connect()).rejects.toThrow();
    await c.end().catch(() => undefined);
  });
});

/** Funkcje SECURITY DEFINER poza schematami systemowymi, które łamią zasady. */
async function unsafeDefinerFunctions(): Promise<string[]> {
  const { rows } = await admin.query<{ fn: string }>(
    `select p.oid::regprocedure::text as fn
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.prosecdef
       and n.nspname not in ('pg_catalog', 'information_schema')
       and (pg_get_userbyid(p.proowner) <> $1
            or not coalesce(p.proconfig::text[] && array['search_path=""'], false)
            or has_function_privilege('public', p.oid, 'EXECUTE'))
     order by 1`,
    [AUTH_ROLE],
  );
  return rows.map((r) => r.fn);
}

describe("strażnik funkcji SECURITY DEFINER", () => {
  it(`każda ma właściciela ${AUTH_ROLE}, search_path='' i brak EXECUTE dla PUBLIC`, async () => {
    expect(await unsafeDefinerFunctions()).toEqual([]);
  });

  it("test negatywny: funkcja bez przypiętego search_path zostaje wykryta", async () => {
    await admin.query(
      `create function auth.ryzykowna() returns int language sql security definer as 'select 1'`,
    );
    try {
      await admin.query(`alter function auth.ryzykowna() owner to ${AUTH_ROLE}`);
      await admin.query(`revoke all on function auth.ryzykowna() from public`);
      expect(await unsafeDefinerFunctions()).toEqual(["auth.ryzykowna()"]);
    } finally {
      await admin.query("drop function auth.ryzykowna()");
    }
  });
});
