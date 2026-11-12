import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RateLimiter } from "../src/auth/rate-limiter.js";
import { createTestValkey } from "./valkey-helpers.js";

let env: Awaited<ReturnType<typeof createTestValkey>>;
let limiter: RateLimiter;

beforeAll(async () => {
  env = await createTestValkey();
  limiter = new RateLimiter(env.valkey, env.config);
});

afterAll(async () => {
  await env.cleanup();
});

describe("RateLimiter", () => {
  it("5 prób przechodzi, 6. jest blokowana i podaje czas do odblokowania", async () => {
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await limiter.hit("login:a", 5, 900));
    expect(results.slice(0, 5).every((r) => r.allowed)).toBe(true);
    expect(results.map((r) => r.remaining)).toEqual([4, 3, 2, 1, 0, 0]);
    const sixth = results[5];
    expect(sixth?.allowed).toBe(false);
    expect(sixth?.retryAfterS).toBeGreaterThan(890);
    expect(sixth?.retryAfterS).toBeLessThanOrEqual(900);
  });

  it("kolejne próby NIE przedłużają okna (atakujący nie odsunie odblokowania)", async () => {
    await limiter.hit("login:b", 1, 900);
    await env.valkey.client.expire(`${env.config.VALKEY_KEY_PREFIX}rl:login:b`, 100);
    const r = await limiter.hit("login:b", 1, 900);
    expect(r.allowed).toBe(false);
    expect(r.retryAfterS).toBeLessThanOrEqual(100);
  });

  it("reset czyści licznik", async () => {
    for (let i = 0; i < 3; i++) await limiter.hit("login:c", 3, 900);
    expect((await limiter.hit("login:c", 3, 900)).allowed).toBe(false);
    await limiter.reset("login:c");
    expect((await limiter.hit("login:c", 3, 900)).allowed).toBe(true);
  });

  it("liczniki różnych kluczy są niezależne", async () => {
    for (let i = 0; i < 2; i++) await limiter.hit("login:d", 1, 900);
    expect((await limiter.hit("login:e", 1, 900)).allowed).toBe(true);
  });

  it("okno wygasa – po jego upływie próby znów przechodzą", async () => {
    await limiter.hit("login:f", 1, 1);
    expect((await limiter.hit("login:f", 1, 1)).allowed).toBe(false);
    await sleep(1_100);
    expect((await limiter.hit("login:f", 1, 1)).allowed).toBe(true);
  });

  it("równoległe próby są liczone atomowo (brak „wyścigu” przy 20 naraz)", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => limiter.hit("login:g", 5, 900)),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });
});
