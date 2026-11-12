import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.js";

const valid = {
  DB_APP_USER: "u",
  DB_APP_PASSWORD: "tajne-haslo-pg",
  POSTGRES_DB: "db",
  VALKEY_PASSWORD: "tajne-haslo-valkey",
};

describe("loadConfig", () => {
  it("uzupełnia wartości domyślne (lokalne adresy, standardowe porty)", () => {
    const cfg = loadConfig(valid);
    expect(cfg).toMatchObject({
      NODE_ENV: "development",
      API_HOST: "127.0.0.1",
      API_PORT: 3001,
      POSTGRES_PORT: 5432,
      VALKEY_PORT: 6379,
    });
  });

  it("nie wymaga hasła superużytkownika – API go nie zna", () => {
    const cfg = loadConfig({ ...valid, POSTGRES_PASSWORD: "admin" });
    expect(cfg).not.toHaveProperty("POSTGRES_PASSWORD");
    expect(cfg).not.toHaveProperty("POSTGRES_USER");
  });

  it("zamienia porty z tekstu na liczby", () => {
    expect(loadConfig({ ...valid, API_PORT: "4000" }).API_PORT).toBe(4000);
  });

  it("odrzuca brakujące hasło i niepoprawny port, wymieniając nazwy zmiennych", () => {
    const zle = { ...valid, DB_APP_PASSWORD: undefined, API_PORT: "99999" };
    expect(() => loadConfig(zle)).toThrow(ConfigError);
    try {
      loadConfig(zle);
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("DB_APP_PASSWORD");
      expect(msg).toContain("API_PORT");
    }
  });

  it("nigdy nie umieszcza wartości zmiennych w komunikacie błędu", () => {
    try {
      loadConfig({ ...valid, POSTGRES_PORT: "nie-liczba" });
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).not.toContain("tajne-haslo-pg");
      expect(msg).not.toContain("tajne-haslo-valkey");
      return;
    }
    expect.fail("loadConfig powinien rzucić błąd");
  });
});
