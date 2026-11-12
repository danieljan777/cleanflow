import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "./config.js";

const valid = {
  DB_APP_USER: "u",
  DB_APP_PASSWORD: "tajne-haslo-pg",
  POSTGRES_DB: "db",
  VALKEY_PASSWORD: "tajne-haslo-valkey",
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

describe("MFA_ENCRYPTION_KEY", () => {
  it("jest wymagany", () => {
    const rest: Partial<typeof valid> = { ...valid };
    delete rest.MFA_ENCRYPTION_KEY;
    expect(() => loadConfig(rest)).toThrow(/MFA_ENCRYPTION_KEY/);
  });

  it.each([
    ["za krótki (16 B)", Buffer.alloc(16, 1).toString("base64")],
    ["za długi (33 B)", Buffer.alloc(33, 1).toString("base64")],
    ["nie base64", "!".repeat(44)],
  ])("odrzuca klucz: %s", (_label, key) => {
    expect(() => loadConfig({ ...valid, MFA_ENCRYPTION_KEY: key })).toThrow(/MFA_ENCRYPTION_KEY/);
  });

  it("komunikat błędu nie zawiera wartości klucza", () => {
    const key = Buffer.alloc(16, 9).toString("base64");
    let message = "";
    try {
      loadConfig({ ...valid, MFA_ENCRYPTION_KEY: key });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/MFA_ENCRYPTION_KEY/);
    expect(message).not.toContain(key);
  });
});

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

  it("domyślne ustawienia sesji i CSRF dla środowiska deweloperskiego", () => {
    expect(loadConfig(valid)).toMatchObject({
      VALKEY_KEY_PREFIX: "cf:",
      WEB_ORIGINS: ["http://localhost:3000"],
      SESSION_COOKIE_SECURE: false,
    });
  });

  it("WEB_ORIGINS: lista rozdzielona przecinkami; odrzuca nie-URL", () => {
    expect(
      loadConfig({ ...valid, WEB_ORIGINS: "https://app.cleanflow.pl, https://cleanflow.pl" })
        .WEB_ORIGINS,
    ).toEqual(["https://app.cleanflow.pl", "https://cleanflow.pl"]);
    expect(() => loadConfig({ ...valid, WEB_ORIGINS: "nie-adres" })).toThrow(ConfigError);
  });

  it("produkcja wymaga SESSION_COOKIE_SECURE=true", () => {
    const prod = { ...valid, NODE_ENV: "production", WEB_APP_URL: "https://app.cleanflow.pl" };
    expect(() => loadConfig(prod)).toThrow(/SESSION_COOKIE_SECURE/);
    expect(loadConfig({ ...prod, SESSION_COOKIE_SECURE: "true" }).SESSION_COOKIE_SECURE).toBe(true);
  });

  it("produkcja wymaga WEB_APP_URL z https:// (linki z tokenami w e-mailach)", () => {
    const prod = { ...valid, NODE_ENV: "production", SESSION_COOKIE_SECURE: "true" };
    expect(() => loadConfig(prod)).toThrow(/WEB_APP_URL/);
    expect(() => loadConfig({ ...prod, WEB_APP_URL: "http://app.cleanflow.pl" })).toThrow(
      /WEB_APP_URL/,
    );
  });

  it("poczta: domyślnie lokalny Mailpit; SMTP_USER i SMTP_PASSWORD tylko razem", () => {
    expect(loadConfig(valid)).toMatchObject({
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: 1025,
      SMTP_SECURE: false,
      WEB_APP_URL: "http://localhost:3000",
    });
    expect(() => loadConfig({ ...valid, SMTP_USER: "u" })).toThrow(/SMTP_USER/);
    expect(loadConfig({ ...valid, SMTP_USER: "u", SMTP_PASSWORD: "p" }).SMTP_USER).toBe("u");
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
