import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { connectionFromEnv, loadRootEnv } from "@cleanflow/db";
import { DEMO_ACCOUNT, LEGAL_DOCUMENTS } from "@cleanflow/shared";
import { hash } from "@node-rs/argon2";
import { type APIRequestContext, type Page, request } from "@playwright/test";
import { Redis } from "ioredis";
import { Secret, TOTP } from "otpauth";
import pg from "pg";
import { MAILPIT_API, STATE_FILE, WEB_URL } from "./config.ts";

/**
 * Pomocniki testów w przeglądarce. Konta zakładamy BEZPOŚREDNIO w jednorazowej bazie
 * (szybko, bez limitu 10 rejestracji/IP) – przez formularz idzie tylko test samej rejestracji.
 * Połączenia tworzone leniwie: plik stanu powstaje dopiero po starcie API (webServer).
 */
interface State {
  dbName: string;
  valkeyPrefix: string;
  mailDomain: string;
}
let cached: { state: State; admin: pg.Pool; valkey: Redis } | undefined;
function env() {
  if (!cached) {
    loadRootEnv();
    const state = JSON.parse(readFileSync(STATE_FILE, "utf8")) as State;
    cached = {
      state,
      admin: new pg.Pool({ ...connectionFromEnv("admin"), database: state.dbName, max: 2 }),
      valkey: new Redis({
        host: "127.0.0.1",
        port: Number(process.env.VALKEY_PORT ?? 6379),
        password: process.env.VALKEY_PASSWORD ?? "",
      }),
    };
  }
  return cached;
}

export const PASSWORD = "haslo-do-testow-e2e";
/**
 * Te same koszty co API. Algorytm domyślny biblioteki to Argon2id (bez const enum) – inny
 * format skrótu odrzuciłby CHECK w auth.user_credentials.
 */
const ARGON2 = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };
let passwordHash: Promise<string> | undefined;
const hashed = () => (passwordHash ??= hash(PASSWORD, ARGON2));

/** Unikalny adres w domenie przebiegu (sprzątanej po testach). */
export const email = (name: string) =>
  `${name}-${randomBytes(3).toString("hex")}@${env().state.mailDomain}`;

export interface Account {
  email: string;
  password: string;
  userId: string;
  tenantId: string;
  fullName: string;
  tenantName: string;
}

export async function createAccount(
  name: string,
  opts: { fullName?: string; tenantName?: string } = {},
): Promise<Account> {
  const a: Account = {
    email: email(name),
    password: PASSWORD,
    userId: randomUUID(),
    tenantId: randomUUID(),
    fullName: opts.fullName ?? "Ola Nowak",
    tenantName: opts.tenantName ?? `Firma ${name}`,
  };
  await env().admin.query("select auth.register($1, $2, null, $3, $4, $5, $6, $7, $8)", [
    a.tenantId,
    a.tenantName,
    a.userId,
    a.email,
    a.fullName,
    await hashed(),
    LEGAL_DOCUMENTS.terms.version,
    LEGAL_DOCUMENTS.privacy.version,
  ]);
  return a;
}

export async function addMembership(userId: string, tenantId: string, role: string) {
  await env().admin.query(
    "insert into memberships (tenant_id, user_id, role) values ($1, $2, $3)",
    [tenantId, userId, role],
  );
}

export async function dbQuery<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []) {
  return (await env().admin.query<T>(sql, params)).rows;
}

/** Kod TOTP (przesunięcie w oknach po 30 s). */
export const totp = (secret: string, windows = 0) =>
  TOTP.generate({
    secret: Secret.fromBase32(secret),
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    timestamp: Date.now() + windows * 30_000,
  });

/** Włącza 2FA kodem z POPRZEDNIEGO okna – bieżący zostaje wolny dla testu logowania. */
export async function enableMfa(a: Account): Promise<{ secret: string; codes: string[] }> {
  const ctx = await request.newContext({ baseURL: WEB_URL, extraHTTPHeaders: { Origin: WEB_URL } });
  try {
    const login = await ctx.post("/api/auth/login", {
      data: { email: a.email, password: a.password },
    });
    if (!login.ok()) throw new Error(`login ${String(login.status())}`);
    const setup = await ctx.post("/api/auth/mfa/setup", { data: {} });
    const { secret } = (await setup.json()) as { secret: string };
    const enable = await ctx.post("/api/auth/mfa/enable", { data: { code: totp(secret, -1) } });
    if (!enable.ok()) throw new Error(`enable ${String(enable.status())}: ${await enable.text()}`);
    const { recoveryCodes } = (await enable.json()) as { recoveryCodes: string[] };
    return { secret, codes: recoveryCodes };
  } finally {
    await ctx.dispose();
  }
}

/**
 * Logowanie bez formularza – ciasteczko sesji trafia do kontekstu przeglądarki tej strony.
 *
 * Logowanie jest tu infrastrukturą testu, nie jego przedmiotem, więc nie może zużywać wspólnego
 * (per IP) budżetu prób: wszystkie testy idą z 127.0.0.1, a API pozwala na 50 logowań z IP na
 * 15 minut – bez zerowania suite przekraczał ten próg i końcowe testy dostawały 429. Zerujemy
 * tylko liczniki per IP (patrz `resetRateLimits`); licznik per e-mail zostaje. Test, który
 * kiedyś sprawdzałby limit per IP w UI, nie może więc używać `loginViaApi` równolegle z innymi.
 */
export async function loginViaApi(page: Page, a: Account, mfaCode?: string) {
  await resetRateLimits();
  const res = await page.request.post("/api/auth/login", {
    headers: { Origin: WEB_URL },
    data: { email: a.email, password: a.password },
  });
  if (!res.ok()) throw new Error(`login ${String(res.status())}: ${await res.text()}`);
  // Konto z 2FA: drugi etap (kod z aplikacji albo zapasowy).
  if (((await res.json()) as { mfaRequired?: boolean }).mfaRequired) {
    if (!mfaCode) throw new Error("konto ma 2FA – podaj kod");
    const v = await page.request.post("/api/auth/mfa/verify", {
      headers: { Origin: WEB_URL },
      data: { code: mfaCode },
    });
    if (!v.ok()) throw new Error(`mfa ${String(v.status())}: ${await v.text()}`);
  }
}

/**
 * Wszystkie testy idą z 127.0.0.1, więc zerujemy liczniki WSPÓLNE (per IP). Liczników per
 * e-mail nie ruszamy – każdy test ma własne adresy, a testy biegną równolegle (wyzerowanie
 * cudzego licznika w trakcie testu limitu dawało fałszywy wynik).
 */
const SHARED_LIMITS = ["login", "register", "forgot", "reset"].map((n) => `rl:${n}:ip:*`);
export async function resetRateLimits() {
  const { valkey, state } = env();
  for (const pattern of SHARED_LIMITS) {
    const keys = await valkey.keys(`${state.valkeyPrefix}${pattern}`);
    if (keys.length) await valkey.del(...keys);
  }
}

interface MailSummary {
  ID: string;
  To: { Address: string }[];
}

/** Treść najnowszego e-maila do adresu (czeka, bo wysyłka idzie w tle). */
export async function waitForMailText(to: string, timeoutMs = 10_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await fetch(`${MAILPIT_API}/search?query=${encodeURIComponent(`to:${to}`)}`);
    const { messages } = (await res.json()) as { messages: MailSummary[] };
    const mine = messages.find((m) => m.To.some((x) => x.Address === to));
    if (mine) {
      const msg = await fetch(`${MAILPIT_API}/message/${mine.ID}`);
      return ((await msg.json()) as { Text: string }).Text;
    }
    if (Date.now() > deadline) throw new Error(`Brak e-maila do ${to}`);
    await sleep(150);
  }
}

/** Osobna „przeglądarka” (kontekst API) zalogowana na konto – np. drugie urządzenie. */
export async function otherDevice(a: Account): Promise<APIRequestContext> {
  const ctx = await request.newContext({ baseURL: WEB_URL, extraHTTPHeaders: { Origin: WEB_URL } });
  const res = await ctx.post("/api/auth/login", { data: { email: a.email, password: a.password } });
  if (!res.ok()) throw new Error(`login ${String(res.status())}`);
  return ctx;
}

/** Symuluje upływ 10 minut na konfigurację 2FA (usuwa oczekujący sekret z Valkey). */
export async function expireMfaSetup(userId: string) {
  const { valkey, state } = env();
  await valkey.del(`${state.valkeyPrefix}mfa_setup:${userId}`);
}

/** Właściciel „od N dni” – przesuwa datę członkostwa (termin 2FA = data + 14 dni). */
export async function setOwnerSince(userId: string, daysAgo: number) {
  await env().admin.query(
    "update memberships set created_at = now() - make_interval(days => $2) where user_id = $1",
    [userId, daysAgo],
  );
}

/**
 * Zasiewa firmę demo pod DOKŁADNIE tym adresem, hasłem i identyfikatorami, które znają:
 * przycisk „Wypróbuj konto demo” (`DEMO_ACCOUNT`) i `pnpm db:seed-demo` (te same stałe ID co
 * w `apps/api/src/cli/seed-demo.ts`) – ta sama funkcja bazy. STAŁE (nie losowe) ID są ważne:
 * testy Playwright biegną równolegle w kilku procesach (workers), więc losowe ID w każdym
 * z nich próbowałoby wstawić drugi raz ten sam e-mail. Idempotentne (create/reset).
 */
const DEMO_TENANT_ID = "de000000-0000-0000-0000-000000000001";
const DEMO_USER_ID = "de000000-0000-0000-0000-000000000002";
export async function ensureDemoAccount(): Promise<{ tenantId: string; userId: string }> {
  await env().admin.query("select auth.admin_seed_demo_tenant($1, $2, $3, $4, $5, $6, $7, $8)", [
    DEMO_TENANT_ID,
    "Demo CleanFlow",
    DEMO_USER_ID,
    DEMO_ACCOUNT.email,
    "Zespół CleanFlow",
    await hash(DEMO_ACCOUNT.password, ARGON2),
    LEGAL_DOCUMENTS.terms.version,
    LEGAL_DOCUMENTS.privacy.version,
  ]);
  return { tenantId: DEMO_TENANT_ID, userId: DEMO_USER_ID };
}
