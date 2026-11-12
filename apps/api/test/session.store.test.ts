import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SessionStore } from "../src/auth/session.store.js";
import {
  SESSION_IDLE_TTL_S,
  SESSION_MAX_AGE_MS,
  SESSION_TOUCH_INTERVAL_MS,
} from "../src/auth/session.store.js";
import { createTestValkey } from "./valkey-helpers.js";

let env: Awaited<ReturnType<typeof createTestValkey>>;
let store: SessionStore;
const userId = randomUUID();
const tenantId = randomUUID();

beforeAll(async () => {
  env = await createTestValkey();
  store = new SessionStore(env.valkey, env.config);
});

afterAll(async () => {
  await env.cleanup();
});

const keyOf = (token: string) =>
  `${env.config.VALKEY_KEY_PREFIX}session:${SessionStore.hashToken(token)}`;

/** Wszystkie klucze i wartości prefiksu testu – do sprawdzenia, czy gdzieś nie ma surowego tokenu. */
async function dump(): Promise<string> {
  const keys = await env.valkey.client.keys(`${env.config.VALKEY_KEY_PREFIX}*`);
  const values = keys.length ? await env.valkey.client.mget(...keys) : [];
  return [...keys, ...values].join("\n");
}

describe("SessionStore", () => {
  it("tworzy sesję; token ma 32 bajty (43 znaki base64url)", async () => {
    const { token, data } = await store.create(userId, tenantId);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(data).toMatchObject({ userId, tenantId });
    expect(await store.get(token)).toMatchObject({ userId, tenantId });
  });

  it("w Valkey jest tylko SHA-256 tokenu – surowego tokenu nie ma ani w kluczach, ani w wartościach", async () => {
    const { token } = await store.create(userId, tenantId);
    const all = await dump();
    expect(all).not.toContain(token);
    expect(all).toContain(SessionStore.hashToken(token));
  });

  it("każde utworzenie sesji daje inny token (nowy przy każdym logowaniu)", async () => {
    const a = await store.create(userId, tenantId);
    const b = await store.create(userId, tenantId);
    expect(a.token).not.toBe(b.token);
  });

  it("czas wygaśnięcia ≈ 7 dni bezczynności", async () => {
    const { token } = await store.create(userId, tenantId);
    const ttl = await env.valkey.client.ttl(keyOf(token));
    expect(ttl).toBeGreaterThan(SESSION_IDLE_TTL_S - 5);
    expect(ttl).toBeLessThanOrEqual(SESSION_IDLE_TTL_S);
  });

  it("nieznany, uszkodzony lub zbyt długi token → null", async () => {
    expect(await store.get("A".repeat(43))).toBeNull();
    expect(await store.get("krotki")).toBeNull();
    expect(await store.get(`${"A".repeat(43)}x`)).toBeNull();
    expect(await store.get("../../etc/passwd............................")).toBeNull();
  });

  it("sesja starsza niż 30 dni → null i zostaje usunięta, mimo że klucz jeszcze istnieje", async () => {
    const { token, data } = await store.create(userId, tenantId);
    const old = {
      ...data,
      createdAt: Date.now() - SESSION_MAX_AGE_MS - 1000,
      lastSeenAt: Date.now(),
    };
    await env.valkey.client.set(keyOf(token), JSON.stringify(old), "EX", 3600);
    expect(await store.get(token)).toBeNull();
    expect(await env.valkey.client.exists(keyOf(token))).toBe(0);
  });

  it("odświeża czas bezczynności, gdy od ostatniej aktywności minęła > 1 h", async () => {
    const { token, data } = await store.create(userId, tenantId);
    const stale = { ...data, lastSeenAt: Date.now() - SESSION_TOUCH_INTERVAL_MS - 1000 };
    await env.valkey.client.set(keyOf(token), JSON.stringify(stale), "EX", 60);
    const s = await store.get(token);
    expect(s?.lastSeenAt).toBeGreaterThan(stale.lastSeenAt);
    expect(await env.valkey.client.ttl(keyOf(token))).toBeGreaterThan(SESSION_IDLE_TTL_S - 5);
  });

  it("nie odświeża przy każdym żądaniu (mniej zapisów)", async () => {
    const { token } = await store.create(userId, tenantId);
    await env.valkey.client.expire(keyOf(token), 100);
    await store.get(token);
    expect(await env.valkey.client.ttl(keyOf(token))).toBeLessThanOrEqual(100);
  });

  it("setTenant zmienia firmę bez zmiany czasu wygaśnięcia", async () => {
    const { token } = await store.create(userId, tenantId);
    await env.valkey.client.expire(keyOf(token), 500);
    const other = randomUUID();
    expect(await store.setTenant(token, other)).toBe(true);
    expect((await store.get(token))?.tenantId).toBe(other);
    expect(await env.valkey.client.ttl(keyOf(token))).toBeLessThanOrEqual(500);
  });

  it("setTenant na nieistniejącej sesji → false i nie tworzy jej", async () => {
    const ghost = "B".repeat(43);
    expect(await store.setTenant(ghost, tenantId)).toBe(false);
    expect(await env.valkey.client.exists(keyOf(ghost))).toBe(0);
  });

  it("destroy usuwa sesję", async () => {
    const { token } = await store.create(userId, tenantId);
    await store.destroy(token);
    expect(await store.get(token)).toBeNull();
  });

  it("indeks sesji osoby zawiera skróty, nie tokeny; destroy usuwa wpis z indeksu", async () => {
    const owner = randomUUID();
    const { token } = await store.create(owner, tenantId);
    const indexKey = `${env.config.VALKEY_KEY_PREFIX}user_sessions:${owner}`;
    expect(await env.valkey.client.smembers(indexKey)).toEqual([SessionStore.hashToken(token)]);
    await store.destroy(token);
    expect(await env.valkey.client.smembers(indexKey)).toEqual([]);
  });

  it("destroyAllForUser usuwa wszystkie sesje osoby, oprócz wskazanej; innych osób nie rusza", async () => {
    const owner = randomUUID();
    const other = randomUUID();
    const a = await store.create(owner, tenantId);
    const b = await store.create(owner, tenantId);
    const c = await store.create(owner, tenantId);
    const foreign = await store.create(other, tenantId);

    expect(await store.destroyAllForUser(owner, c.token)).toBe(2);
    expect(await store.get(a.token)).toBeNull();
    expect(await store.get(b.token)).toBeNull();
    expect(await store.get(c.token)).not.toBeNull();
    expect(await store.get(foreign.token)).not.toBeNull();

    expect(await store.destroyAllForUser(owner)).toBe(1);
    expect(await store.get(c.token)).toBeNull();
    expect(await store.destroyAllForUser(owner)).toBe(0);
  });

  it("uszkodzony JSON w Valkey → null i usunięcie klucza", async () => {
    const token = "C".repeat(43);
    await env.valkey.client.set(keyOf(token), "{nie-json", "EX", 60);
    expect(await store.get(token)).toBeNull();
    expect(await env.valkey.client.exists(keyOf(token))).toBe(0);
  });
});
