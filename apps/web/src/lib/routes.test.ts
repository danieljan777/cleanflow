import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../proxy";
import { isPublicPath, loginUrl } from "./routes";

const req = (path: string, cookie?: string) =>
  new NextRequest(new URL(path, "http://localhost:3000"), {
    headers: cookie ? { cookie } : {},
  });

describe("proxy – pierwsza warstwa ochrony stron", () => {
  it("bez ciasteczka sesji: strona aplikacji → 307 do logowania z powrotem na tę stronę", () => {
    const res = proxy(req("/zlecenia?id=7"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/logowanie?dalej=%2Fzlecenia%3Fid%3D7",
    );
  });

  it("pulpit (przeniesiony z /) nadal wymaga sesji", () => {
    const res = proxy(req("/pulpit"));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/logowanie?dalej=%2Fpulpit");
  });

  it.each(["cf_session=abc", "__Host-cf_session=abc"])(
    "z ciasteczkiem %s → przepuszcza (z CSP)",
    (c) => {
      const res = proxy(req("/zlecenia", c));
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("content-security-policy")).toContain("'nonce-");
    },
  );

  it("strona główna jest publiczna – bez ciasteczka też przepuszcza (landing)", () => {
    const res = proxy(req("/"));
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-security-policy")).toContain("'nonce-");
  });

  it("inne ciasteczko o podobnej nazwie nie wystarcza", () => {
    expect(proxy(req("/zlecenia", "cf_session_x=1; xcf_session=1")).status).toBe(307);
  });

  it.each(["/logowanie", "/rejestracja", "/nie-pamietam-hasla", "/ustaw-haslo", "/regulamin"])(
    "strona publiczna %s bez sesji → bez przekierowania",
    (path) => {
      expect(proxy(req(path)).headers.get("location")).toBeNull();
    },
  );
});

describe("isPublicPath / loginUrl", () => {
  it("dopasowuje całe segmenty, nie przedrostki", () => {
    expect(isPublicPath("/logowanie")).toBe(true);
    expect(isPublicPath("/logowanie/x")).toBe(true);
    expect(isPublicPath("/logowanie-admin")).toBe(false);
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/pulpit")).toBe(false);
  });

  it("pulpit bez ?dalej=, inne strony z zakodowaną ścieżką", () => {
    expect(loginUrl("/")).toBe("/logowanie");
    expect(loginUrl("/a?b=1")).toBe("/logowanie?dalej=%2Fa%3Fb%3D1");
  });
});
