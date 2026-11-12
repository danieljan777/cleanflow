import { randomBytes } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { type Algorithm, hash, parseOptions, verify } from "@node-rs/argon2";

/**
 * Parametry Argon2id wg OWASP Password Storage Cheat Sheet: 19 MiB pamięci, 2 przebiegi, 1 wątek.
 * `algorithm: 2` = Algorithm.Argon2id (const enum z biblioteki nie jest dostępny przy isolatedModules).
 */
export const ARGON2_PARAMS = {
  // Algorithm to `const enum` z deklaracji biblioteki – przy isolatedModules nie da się go
  // zaimportować jako wartości; 2 to Algorithm.Argon2id (sprawdza test formatu skrótu).
  // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment
  algorithm: 2 as Algorithm,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

@Injectable()
export class PasswordService {
  /**
   * Skrót losowego hasła, z którym porównujemy, gdy e-mail nie istnieje. Dzięki temu odpowiedź
   * dla nieznanego konta trwa tyle samo co dla złego hasła – czas nie zdradza, czy konto istnieje.
   */
  private readonly dummyHash: Promise<string> = hash(
    randomBytes(32).toString("hex"),
    ARGON2_PARAMS,
  );

  hash(password: string): Promise<string> {
    return hash(password, ARGON2_PARAMS);
  }

  /**
   * Weryfikuje hasło. Gdy `storedHash` jest null (brak konta), i tak liczy Argon2 na skrócie
   * fikcyjnym i zwraca false. Uszkodzony skrót = false (nigdy wyjątek do klienta).
   */
  async verify(storedHash: string | null, password: string): Promise<boolean> {
    const target = storedHash ?? (await this.dummyHash);
    let ok: boolean;
    try {
      ok = await verify(target, password);
    } catch {
      ok = false;
    }
    return storedHash !== null && ok;
  }

  /** Czy skrót powstał ze słabszymi parametrami niż obecne – wtedy przeliczyć przy logowaniu. */
  needsRehash(storedHash: string): boolean {
    try {
      const p = parseOptions(storedHash);
      return (
        p.memoryCost < ARGON2_PARAMS.memoryCost ||
        p.timeCost < ARGON2_PARAMS.timeCost ||
        p.parallelism !== ARGON2_PARAMS.parallelism
      );
    } catch {
      return true;
    }
  }
}
