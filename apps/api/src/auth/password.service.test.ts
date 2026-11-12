import { describe, expect, it } from "vitest";
import { ARGON2_PARAMS, PasswordService } from "./password.service.js";

const svc = new PasswordService();
const PASSWORD = "dlugie-haslo-123";

describe("PasswordService", () => {
  it("tworzy skrót Argon2id z parametrami OWASP (19 MiB, t=2, p=1)", async () => {
    const h = await svc.hash(PASSWORD);
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/);
    expect(h).not.toContain(PASSWORD);
  });

  it("dwa skróty tego samego hasła różnią się (losowa sól)", async () => {
    expect(await svc.hash(PASSWORD)).not.toBe(await svc.hash(PASSWORD));
  });

  it("weryfikuje poprawne hasło i odrzuca złe", async () => {
    const h = await svc.hash(PASSWORD);
    expect(await svc.verify(h, PASSWORD)).toBe(true);
    expect(await svc.verify(h, "dlugie-haslo-124")).toBe(false);
  });

  it("brak konta (null) → false, ale Argon2 i tak jest liczony (czas nie zdradza istnienia konta)", async () => {
    const h = await svc.hash(PASSWORD);
    // rozgrzewka (pierwsze wywołanie liczy też skrót fikcyjny)
    await svc.verify(null, PASSWORD);

    const time = async (fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      await fn();
      return performance.now() - t0;
    };
    const runs = 5;
    let known = 0;
    let unknown = 0;
    for (let i = 0; i < runs; i++) {
      known += await time(() => svc.verify(h, "zle-haslo-xxxx"));
      unknown += await time(() => svc.verify(null, "zle-haslo-xxxx"));
    }
    expect(await svc.verify(null, PASSWORD)).toBe(false);
    // Bez fikcyjnego skrótu „nieznany e-mail” trwałby ~0 ms – tu musi kosztować tyle co Argon2.
    const ratio = unknown / known;
    console.info(
      `Argon2id verify: znane konto ${(known / runs).toFixed(1)} ms, nieznane ${(unknown / runs).toFixed(1)} ms (stosunek ${ratio.toFixed(2)})`,
    );
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it("uszkodzony skrót w bazie → false, bez wyjątku", async () => {
    expect(await svc.verify("$argon2id$smieci", PASSWORD)).toBe(false);
  });

  it("needsRehash: słabsze parametry → true, aktualne → false", async () => {
    expect(svc.needsRehash(await svc.hash(PASSWORD))).toBe(false);
    const weak = "$argon2id$v=19$m=4096,t=1,p=1$c29sdHNvbHQ$aGFzaGhhc2hoYXNoaGFzaA";
    expect(svc.needsRehash(weak)).toBe(true);
    expect(svc.needsRehash("nie-skrot")).toBe(true);
  });

  it("parametry zgodne z minimum OWASP", () => {
    expect(ARGON2_PARAMS.memoryCost).toBeGreaterThanOrEqual(19_456);
    expect(ARGON2_PARAMS.timeCost).toBeGreaterThanOrEqual(2);
  });
});
