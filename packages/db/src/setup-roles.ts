import pg from "pg";
import type { DbConnection } from "./env.js";

export interface RoleCredentials {
  user: string;
  password: string;
}

const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Rola-właściciel funkcji logowania (schemat `auth`). NOLOGIN – nie da się nią połączyć z bazą;
 * BYPASSRLS – funkcje SECURITY DEFINER muszą znaleźć osobę po e-mailu, zanim znana jest firma.
 * Nazwa jest stała, bo używa jej migracja `0002_auth.sql` (rola nie ma hasła, więc to nie sekret).
 */
export const AUTH_ROLE = "cleanflow_auth";

/**
 * Konfiguruje role i uprawnienia w bazie `admin.database`. Idempotentne – można uruchamiać wielokrotnie.
 *
 * Wykonywane jako superużytkownik (admin), w jednej transakcji:
 * 1. tworzy role owner i app (lub aktualizuje ich atrybuty i hasła),
 * 2. przekazuje bazę oraz istniejące obiekty w schematach public i drizzle roli owner,
 * 3. nadaje app wyłącznie DML (SELECT/INSERT/UPDATE/DELETE), także dla przyszłych tabel,
 * 4. tworzy rolę AUTH_ROLE i schemat `auth`; app może tylko WYWOŁYWAĆ funkcje z `auth`.
 *
 * Role są obiektami całego serwera PostgreSQL, a ich hasła pochodzą ze środowiska –
 * dlatego ten krok nie jest migracją (hasła nie mogą trafić do repozytorium).
 */
export async function setupRoles(
  admin: DbConnection,
  owner: RoleCredentials,
  app: RoleCredentials,
): Promise<void> {
  for (const r of [owner, app]) {
    if (!ROLE_NAME.test(r.user)) throw new Error(`Niepoprawna nazwa roli: ${r.user}`);
  }
  if (owner.user === app.user) throw new Error("Role owner i app muszą być różne");
  if (owner.user === admin.user || app.user === admin.user) {
    throw new Error("Role owner i app muszą być różne od superużytkownika");
  }
  if (owner.user === AUTH_ROLE || app.user === AUTH_ROLE) {
    throw new Error(`Nazwa ${AUTH_ROLE} jest zarezerwowana`);
  }

  const client = new pg.Client(admin);
  await client.connect();
  const id = (name: string) => client.escapeIdentifier(name);
  const db = id(admin.database);
  const ownerId = id(owner.user);
  const appId = id(app.user);
  const authId = id(AUTH_ROLE);

  try {
    await client.query("begin");

    // 1. Role: logowanie tak, żadnych uprawnień administracyjnych, brak omijania RLS.
    const attrs = "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS";
    for (const r of [owner, app]) {
      const exists = await client.query("select 1 from pg_roles where rolname = $1", [r.user]);
      const verb = exists.rowCount ? "ALTER" : "CREATE";
      // DDL nie przyjmuje parametrów ($1) – literał hasła jest escapowany przez sterownik.
      await client.query(
        `${verb} ROLE ${id(r.user)} WITH ${attrs} PASSWORD ${client.escapeLiteral(r.password)}`,
      );
    }

    // 2. Własność: owner przejmuje bazę (a więc schemat public, należący do pg_database_owner)…
    await client.query(`ALTER DATABASE ${db} OWNER TO ${ownerId}`);
    await client.query(`REVOKE ALL ON DATABASE ${db} FROM PUBLIC`);
    await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${appId}`);

    // …oraz obiekty utworzone wcześniej przez superużytkownika (np. migracje sprzed tego kroku).
    const relations = await client.query<{ kind: string; name: string }>(`
      select case c.relkind when 'm' then 'MATERIALIZED VIEW' when 'v' then 'VIEW' else 'TABLE' end as kind,
             format('%I.%I', n.nspname, c.relname) as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'drizzle')
        and c.relkind in ('r', 'p', 'v', 'm')
        and c.relowner = (select oid from pg_roles where rolname = current_user)`);
    for (const r of relations.rows) {
      await client.query(`ALTER ${r.kind} ${r.name} OWNER TO ${ownerId}`);
    }
    // Sekwencje powiązane z tabelami zmieniły właściciela razem z nimi; pozostałe – osobno.
    const sequences = await client.query<{ name: string }>(`
      select format('%I.%I', n.nspname, c.relname) as name
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'drizzle') and c.relkind = 'S'
        and c.relowner = (select oid from pg_roles where rolname = current_user)`);
    for (const s of sequences.rows) {
      await client.query(`ALTER SEQUENCE ${s.name} OWNER TO ${ownerId}`);
    }
    const drizzleSchema = await client.query(
      "select 1 from pg_namespace where nspname = 'drizzle'",
    );
    if (drizzleSchema.rowCount) {
      await client.query(`ALTER SCHEMA drizzle OWNER TO ${ownerId}`);
      // Historia migracji nie jest sprawą API.
      await client.query(`REVOKE ALL ON SCHEMA drizzle FROM PUBLIC`);
    }

    // 3. Uprawnienia app: tylko DML; brak CREATE w schemacie, brak TRUNCATE/REFERENCES/TRIGGER.
    //    Najpierw REVOKE ALL – skrypt doprowadza do stanu wzorcowego, także gdy ktoś nadał coś ręcznie.
    await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await client.query(`REVOKE ALL ON SCHEMA public FROM ${appId}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${appId}`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${appId}`);
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appId}`,
    );
    await client.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${appId}`);
    await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appId}`);
    // Uprawnienia domyślne: każda przyszła tabela tworzona przez owner (migracje) od razu dostępna dla app.
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public REVOKE ALL ON TABLES FROM ${appId}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public
       GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${appId}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${appId}`,
    );
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA public
       GRANT USAGE, SELECT ON SEQUENCES TO ${appId}`,
    );

    // 4. Logowanie: rola AUTH_ROLE i schemat `auth`.
    const authExists = await client.query("select 1 from pg_roles where rolname = $1", [AUTH_ROLE]);
    await client.query(
      `${authExists.rowCount ? "ALTER" : "CREATE"} ROLE ${authId} WITH NOLOGIN NOSUPERUSER
       NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD NULL`,
    );
    // owner (migracje) może przekazać funkcje roli AUTH_ROLE (ALTER FUNCTION … OWNER TO),
    // ale NIE dziedziczy jej uprawnień (INHERIT FALSE) – BYPASSRLS i tak nie jest dziedziczone.
    await client.query(`GRANT ${authId} TO ${ownerId} WITH INHERIT FALSE, SET TRUE`);

    await client.query(`CREATE SCHEMA IF NOT EXISTS auth AUTHORIZATION ${ownerId}`);
    await client.query(`ALTER SCHEMA auth OWNER TO ${ownerId}`);
    await client.query(`REVOKE ALL ON SCHEMA auth FROM PUBLIC`);
    await client.query(`REVOKE ALL ON SCHEMA auth FROM ${appId}`);
    await client.query(`GRANT USAGE ON SCHEMA auth TO ${appId}`);
    // Nowy właściciel funkcji musi mieć CREATE w jej schemacie.
    await client.query(`GRANT USAGE, CREATE ON SCHEMA auth TO ${authId}`);

    // Funkcje: domyślnie PostgreSQL daje EXECUTE wszystkim (PUBLIC) – odbieramy to dla funkcji
    // tworzonych przez owner i nadajemy jawnie tylko app. Bez tego app nie wywoła też
    // app_current_tenant() używanej w politykach RLS.
    await client.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`,
    );
    for (const schema of ["public", "auth"]) {
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${ownerId} IN SCHEMA ${schema}
         GRANT EXECUTE ON FUNCTIONS TO ${appId}`,
      );
      await client.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${schema} FROM PUBLIC`);
      await client.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ${schema} FROM ${appId}`);
      await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${schema} TO ${appId}`);
    }
    // Tabele w `auth` (dane logowania) – app nie dostaje do nich ŻADNYCH uprawnień.
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM PUBLIC`);
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM ${appId}`);

    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    await client.end();
  }
}
