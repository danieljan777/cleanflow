import { describe, expect, it } from "vitest";
import { buildCsp, createNonce } from "./csp";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("buildCsp", () => {
  const prod = buildCsp("abc123", false);

  it("skrypty tylko własne i z nonce; bez 'unsafe-inline' i 'unsafe-eval' na produkcji", () => {
    expect(directive(prod, "script-src")).toBe("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(prod).not.toContain("unsafe-inline");
    expect(prod).not.toContain("unsafe-eval");
  });

  it("brak osadzania w obcych ramkach, brak wtyczek, formularze tylko do siebie", () => {
    expect(directive(prod, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(prod, "object-src")).toBe("object-src 'none'");
    expect(directive(prod, "form-action")).toBe("form-action 'self'");
  });

  it("żadnych zewnętrznych domen (fonty, obrazy, połączenia)", () => {
    expect(prod).not.toMatch(/https?:\/\//);
    expect(directive(prod, "font-src")).toBe("font-src 'self'");
    expect(directive(prod, "connect-src")).toBe("connect-src 'self'");
  });

  it("tryb deweloperski: 'unsafe-eval', style inline (narzędzia Next.js) i WebSocket – tylko tam", () => {
    const dev = buildCsp("n", true);
    expect(directive(dev, "script-src")).toContain("'unsafe-eval'");
    expect(directive(dev, "style-src")).toBe("style-src 'self' 'unsafe-inline'");
    expect(directive(dev, "connect-src")).toBe("connect-src 'self' ws:");
    expect(dev).not.toContain("upgrade-insecure-requests");
    expect(directive(prod, "style-src")).toBe("style-src 'self' 'nonce-abc123'");
  });
});

describe("createNonce", () => {
  it("16 bajtów w base64, za każdym razem inny", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(new Set(Array.from({ length: 50 }, createNonce)).size).toBe(50);
  });
});
